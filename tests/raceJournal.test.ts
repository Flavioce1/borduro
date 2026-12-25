import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteRace, flushRaces, hasPendingRaces, listRaces, raceRecords, removeUnfinishedWrites, saveRace, saveRaceIfAbsent, writeFileAtomic } from "../app/main/raceJournal";
import { isReplaySource, type RaceJournal } from "../app/shared/api";

const race: RaceJournal = {
  date: "2026-11-30T12:00:00.000Z",
  source: "sensors",
  raceDistanceM: 32000,
  summary: { durationS: 3000, avgPower: 200, minBalancePercent: 18, gapS: 0 },
  exchanges: [{ atS: 1000, question: "Attack?", quickText: "Partly: 300 W for 2 min", verdict: "partial" }],
};

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "coach-journal-"));
});

afterEach(async () => {
  await fs.rm(dir, { force: true, recursive: true });
});

describe("local journal", () => {
  it("returns an empty journal on first use", async () => {
    await expect(listRaces(path.join(dir, "courses"))).resolves.toEqual([]);
  });

  it("reads the old format, skips unreadable files and sorts races", async () => {
    const earlier = { ...race, date: "2026-11-29T11:00:00.000Z", exchanges: [] };
    await fs.writeFile(path.join(dir, "old.json"), JSON.stringify(earlier));
    await fs.writeFile(path.join(dir, "unreadable.json"), "{");
    await fs.writeFile(path.join(dir, "incomplete.json"), JSON.stringify({ date: race.date }));
    await saveRace(dir, race);

    await expect(listRaces(dir)).resolves.toEqual([race, earlier]);
  });

  it("reads back the latest feedback after two saves in quick succession", async () => {
    const exchange = race.exchanges[0]!;
    const first = { ...race, exchanges: [{ ...exchange, useful: true }] };
    const second = { ...race, exchanges: [{ ...exchange, useful: false }] };
    const [firstFile, secondFile, races] = await Promise.all([
      saveRace(dir, first),
      saveRace(dir, second),
      listRaces(dir),
    ]);

    expect(firstFile).toBe(secondFile);
    expect(races).toEqual([second]);
    expect(await fs.readdir(dir)).toEqual([path.basename(secondFile)]);
  });

  it("leaves journals of the former replay mode out of the history, without deleting them", async () => {
    await saveRace(dir, race);
    await saveRace(dir, { ...race, date: "2026-11-29T11:00:00.000Z", source: "replay 2026-11-20-18-00-00.fit" });
    await saveRace(dir, { ...race, date: "2026-11-28T10:00:00.000Z", source: "rejeu 2026-11-19-18-00-00.fit" });

    await expect(listRaces(dir)).resolves.toEqual([race]);
    expect(await fs.readdir(dir)).toHaveLength(3);
  });

  it("keeps the coach's alerts and their ratings, and still reads journals saved before alerts", async () => {
    const withAlerts: RaceJournal = {
      ...race,
      alerts: [
        { atS: 900, rule: "reserve-below-50", text: "Reserve under 50%. Stay under 262 W to the finish.", useful: true },
        { atS: 1500, rule: "to-go-5km", text: "5 km to go: you can hold 270 W to the line." },
      ],
    };
    const before = { ...race, date: "2026-11-29T11:00:00.000Z" };
    await saveRace(dir, withAlerts);
    await fs.writeFile(path.join(dir, "before-alerts.json"), JSON.stringify(before));

    await expect(listRaces(dir)).resolves.toEqual([withAlerts, before]);
  });

  it("keeps the road ridden and leaves a damaged one out", async () => {
    const withRoad: RaceJournal = { ...race, road: { distanceM: 32_040, route: "Demo Hills", altM: [12, 40.5, null, 18] } };
    const damaged = { ...race, date: "2026-11-28T11:00:00.000Z" };
    await saveRace(dir, withRoad);
    await fs.writeFile(path.join(dir, "damaged-road.json"), JSON.stringify({ ...damaged, road: { distanceM: "far" } }));

    await expect(listRaces(dir)).resolves.toEqual([withRoad, damaged]);
  });

  it("keeps the curves of the race, still reads journals without them, and leaves damaged curves out", async () => {
    const trace = { startS: 0, stepS: 5, cp: 250, power: [200, null, 310], hr: [140, 141, null], reserve: [100, null, 97] };
    const withCurves: RaceJournal = { ...race, trace };
    const before = { ...race, date: "2026-11-29T11:00:00.000Z" };
    const damaged = { ...race, date: "2026-11-28T11:00:00.000Z" };
    await saveRace(dir, withCurves);
    await fs.writeFile(path.join(dir, "before-curves.json"), JSON.stringify(before));
    await fs.writeFile(path.join(dir, "damaged-curves.json"), JSON.stringify({ ...damaged, trace: { ...trace, power: [200, "x"] } }));

    await expect(listRaces(dir)).resolves.toEqual([withCurves, before, damaged]);
  });

  it("skips a journal whose alerts are damaged, like one with a damaged exchange", async () => {
    await fs.writeFile(path.join(dir, "bad-alert.json"), JSON.stringify({ ...race, alerts: [{ atS: "soon", rule: "x", text: "y" }] }));
    await fs.writeFile(path.join(dir, "bad-alerts.json"), JSON.stringify({ ...race, date: "2026-11-28T10:00:00.000Z", alerts: "none" }));
    await expect(listRaces(dir)).resolves.toEqual([]);
  });

  it("keeps that no game was seen, and skips a journal where that is damaged", async () => {
    const alone: RaceJournal = { ...race, sensorsOnly: true };
    await saveRace(dir, alone);
    await fs.writeFile(path.join(dir, "damaged.json"), JSON.stringify({ ...race, date: "2026-11-28T10:00:00.000Z", sensorsOnly: "yes" }));
    await expect(listRaces(dir)).resolves.toEqual([alone]);
  });

  it("deletes the chosen race without touching the others", async () => {
    const other = { ...race, date: "2026-11-28T10:00:00.000Z", exchanges: [] };
    await saveRace(dir, race);
    await saveRace(dir, other);

    await expect(deleteRace(dir, race.date)).resolves.toBe(true);
    await expect(listRaces(dir)).resolves.toEqual([other]);
  });

  it("reports and flushes pending journal writes", async () => {
    const saving = saveRace(dir, race);
    expect(hasPendingRaces()).toBe(true);
    await flushRaces();
    expect(hasPendingRaces()).toBe(false);
    await saving;
    await expect(listRaces(dir)).resolves.toEqual([race]);
  });

  it("does not overwrite an existing or in-flight journal in saveRaceIfAbsent", async () => {
    const older: RaceJournal = { ...race, summary: { ...race.summary, durationS: 1000 }, interrupted: true };
    const first = saveRace(dir, race);
    const second = saveRaceIfAbsent(dir, older);
    expect(await second).toBeUndefined();
    await first;
    await expect(listRaces(dir)).resolves.toEqual([race]);
  });
});

describe("race history for the coach", () => {
  it("keeps the races, leaves the rides out and reads old journals as races", async () => {
    const ride: RaceJournal = { ...race, date: "2026-11-28T10:00:00.000Z", mode: "ride", raceDistanceM: 0 };
    const newRace: RaceJournal = { ...race, date: "2026-11-27T10:00:00.000Z", mode: "race", bonked: true };
    await saveRace(dir, race);
    await saveRace(dir, ride);
    await saveRace(dir, newRace);
    await fs.writeFile(path.join(dir, "bad-mode.json"), JSON.stringify({ ...race, date: "2026-11-26T10:00:00.000Z", mode: "sprint" }));
    const journals = await listRaces(dir);
    expect(journals).toHaveLength(3);
    expect(raceRecords(journals)).toEqual([
      { durationS: 3000, distanceM: 32000, minBalancePercent: 18 },
      { durationS: 3000, distanceM: 32000, minBalancePercent: 18, bonked: true },
    ]);
  });

  it("does not take the distance typed for a distance ridden when no game was seen", () => {
    expect(raceRecords([{ ...race, sensorsOnly: true }])).toEqual([{ durationS: 3000, distanceM: 0, minBalancePercent: 18 }]);
  });

  it("leaves out a race given up on the way, not one whose finish line came earlier than typed", () => {
    // 32 km typed: the game can put its line up to 1.6 km away from there.
    const after = (distanceM: number, durationS: number): RaceJournal => ({ ...race, summary: { ...race.summary, durationS }, road: { distanceM } });
    expect(raceRecords([after(17_000, 1500), after(30_500, 2900), after(32_000, 3100)]).map((r) => r.durationS)).toEqual([2900, 3100]);
  });
});

describe("isReplaySource", () => {
  it("recognizes replays, including journals saved by the French build", () => {
    expect(isReplaySource("replay ride.fit")).toBe(true);
    expect(isReplaySource("rejeu ride.fit")).toBe(true);
    expect(isReplaySource("sensors")).toBe(false);
    expect(isReplaySource("capteurs")).toBe(false);
  });
});

describe("writeFileAtomic", () => {
  const held = () => Object.assign(new Error("held by another program"), { code: "EPERM" });

  it("tries again when Windows holds the file for a moment", async () => {
    const file = path.join(dir, "held.json");
    const rename = vi.spyOn(fs, "rename").mockRejectedValueOnce(held()).mockRejectedValueOnce(held());
    try {
      await writeFileAtomic(file, "{}");
      expect(rename).toHaveBeenCalledTimes(3);
      expect(await fs.readdir(dir)).toEqual(["held.json"]);
    } finally {
      rename.mockRestore();
    }
  });

  it("gives up in the end, and at once on a full disk, leaving the previous version and no temporary file", async () => {
    const file = path.join(dir, "kept.json");
    await writeFileAtomic(file, "before");
    const rename = vi.spyOn(fs, "rename").mockRejectedValue(held());
    try {
      await expect(writeFileAtomic(file, "after")).rejects.toThrow("held by another program");
      rename.mockClear();
      rename.mockRejectedValue(Object.assign(new Error("no space"), { code: "ENOSPC" }));
      await expect(writeFileAtomic(file, "after")).rejects.toThrow("no space");
      expect(rename).toHaveBeenCalledTimes(1);
    } finally {
      rename.mockRestore();
    }
    expect(await fs.readFile(file, "utf8")).toBe("before");
    expect(await fs.readdir(dir)).toEqual(["kept.json"]);
  });

  it("clears at launch what a crash left half written, and nothing else", async () => {
    const names = ["race.json", "race.json.0b0e7a52-8d0c-4f0e-9a55-0123456789ab.tmp", "notes.tmp", "race.json.tmp"];
    for (const name of names) await fs.writeFile(path.join(dir, name), "x");
    await removeUnfinishedWrites([dir, path.join(dir, "missing")]);
    expect((await fs.readdir(dir)).sort()).toEqual(["notes.tmp", "race.json", "race.json.tmp"]);
  });

  it("fsyncs and closes the temp file before renaming it into place", async () => {
    const file = path.join(dir, "atomic.json");
    const events: string[] = [];
    const realOpen = fs.open.bind(fs);
    const openSpy = vi.spyOn(fs, "open").mockImplementation(async (target, flags, mode) => {
      const handle = await realOpen(target, flags, mode);
      const realSync = handle.sync.bind(handle);
      const realClose = handle.close.bind(handle);
      vi.spyOn(handle, "sync").mockImplementation(async () => {
        events.push("sync");
        return realSync();
      });
      vi.spyOn(handle, "close").mockImplementation(async () => {
        events.push("close");
        return realClose();
      });
      return handle;
    });
    const renameSpy = vi.spyOn(fs, "rename").mockImplementation(async (oldPath, newPath) => {
      events.push("rename");
      const { rename } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
      return rename(oldPath, newPath);
    });

    try {
      await writeFileAtomic(file, '{"ok":true}');
      expect(events).toEqual(["sync", "close", "rename"]);
      expect(await fs.readFile(file, "utf8")).toBe('{"ok":true}');
      expect(await fs.readdir(dir)).toEqual(["atomic.json"]);
    } finally {
      openSpy.mockRestore();
      renameSpy.mockRestore();
    }
  });

  it("uses distinct temp files for concurrent writes and keeps the target complete", async () => {
    const file = path.join(dir, "concurrent.json");
    const tempPaths: string[] = [];
    const renameSpy = vi.spyOn(fs, "rename").mockImplementation(async (oldPath, newPath) => {
      tempPaths.push(String(oldPath));
      const { rename } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
      return rename(oldPath, newPath);
    });

    try {
      await Promise.all([
        writeFileAtomic(file, JSON.stringify({ writer: 1 })),
        writeFileAtomic(file, JSON.stringify({ writer: 2 })),
      ]);
      expect(tempPaths).toHaveLength(2);
      expect(new Set(tempPaths).size).toBe(2);
      expect(tempPaths).not.toContain(file);
      expect([1, 2]).toContain(JSON.parse(await fs.readFile(file, "utf8")).writer);
      expect(await fs.readdir(dir)).toEqual(["concurrent.json"]);
    } finally {
      renameSpy.mockRestore();
    }
  });

  it("leaves the previous file intact and removes the temp file when sync fails", async () => {
    const file = path.join(dir, "sync-fail.json");
    await fs.writeFile(file, '{"previous":true}');

    const realOpen = fs.open.bind(fs);
    const openSpy = vi.spyOn(fs, "open").mockImplementation(async (target, flags, mode) => {
      const handle = await realOpen(target, flags, mode);
      vi.spyOn(handle, "sync").mockRejectedValue(Object.assign(new Error("ENOSPC"), { code: "ENOSPC" }));
      return handle;
    });
    const renameSpy = vi.spyOn(fs, "rename");

    try {
      await expect(writeFileAtomic(file, '{"next":true}')).rejects.toThrow("ENOSPC");
      expect(renameSpy).not.toHaveBeenCalled();
      expect(await fs.readFile(file, "utf8")).toBe('{"previous":true}');
      expect(await fs.readdir(dir)).toEqual(["sync-fail.json"]);
    } finally {
      openSpy.mockRestore();
      renameSpy.mockRestore();
    }
  });
});
