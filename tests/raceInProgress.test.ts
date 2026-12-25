import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listRaces, raceRecords, saveRace } from "../app/main/raceJournal";
import { endPendingRace, findGameRide, isRaceInProgress, pendingRace, RaceInProgressStore, resumeRace, saveInterrupted } from "../app/main/raceInProgress";
import type { RaceInProgress, RaceJournal } from "../app/shared/api";
import { fitFile } from "./fixtures/fitFile";

const startedAtMs = Date.UTC(2026, 11, 7, 17, 0, 0);
const rideStartMs = startedAtMs - 60_000;

function race(overrides: Partial<RaceInProgress["resume"]> = {}, savedAtMs = startedAtMs + 20 * 60_000): RaceInProgress {
  const journal: RaceJournal = {
    date: new Date(startedAtMs).toISOString(),
    source: "sensors",
    raceDistanceM: 30_000,
    summary: { durationS: 1200, avgPower: 240, minBalancePercent: 41, gapS: 0 },
    exchanges: [
      { atS: 300, question: "can I attack?", quickText: "Partly: 320 W for 2 min", verdict: "partial", text: "Partly.", ms: 900, useful: true },
      { atS: 1150, question: "how am I doing?", quickText: "Reserve 60%" },
    ],
    alerts: [{ atS: 900, rule: "reserve-below-50", text: "Reserve under 50%. Stay under 270 W to the finish.", useful: false }],
  };
  return {
    version: 1,
    savedAtMs,
    journal,
    resume: {
      startedAtMs,
      mode: "race",
      raceDistanceM: 30_000,
      source: { kind: "sensors" },
      model: { cp: 250, wPrime: 20_000 },
      session: { balanceJ: 12_000, minBalanceJ: 8200, totalJ: 288_000, ridingS: 1200, gapS: 0, durationS: 1200, lastT: 4321.5 },
      balanceAtMs: savedAtMs - 400,
      rideStartMs,
      startDistanceM: 1500,
      finishLine: { laps: 3, targetM: -200, appliedM: -150, manual: false },
      correctionM: -150,
      remainingM: 14_200,
      alerts: { heard: { "reserve-below-50": 1_800_000_000 }, rules: { "reserve-low": [50] } },
      notes: ["Start aligned with the Zwift odometer."],
      ...overrides,
    },
  };
}

let dir: string;
let file: string;
let journalDir: string;
let activitiesDir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "coach-progress-"));
  file = path.join(dir, "race-in-progress.json");
  journalDir = path.join(dir, "courses");
  activitiesDir = path.join(dir, "Activities");
  await fs.mkdir(activitiesDir);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { force: true, recursive: true });
});

describe("autosave of the race in progress", () => {
  it("writes the journal so far and everything needed to resume", async () => {
    const store = new RaceInProgressStore(file);
    await store.write(race());
    const saved: unknown = JSON.parse(await fs.readFile(file, "utf8"));
    expect(saved).toEqual(race());
    expect(isRaceInProgress(saved)).toBe(true);
    await expect(store.read()).resolves.toEqual(race());
  });

  it("writes atomically: no temporary file is left, and a failed write keeps the previous state", async () => {
    const store = new RaceInProgressStore(file);
    await store.write(race());
    vi.spyOn(fs, "rename").mockRejectedValueOnce(new Error("disk full"));
    await expect(store.write(race({ remainingM: 9000 }))).rejects.toThrow("disk full");
    await expect(store.read()).resolves.toEqual(race());
    expect((await fs.readdir(dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    // The next write goes through.
    await store.write(race({ remainingM: 8000 }));
    expect((await store.read())?.resume.remainingM).toBe(8000);
  });

  it("coalesces a burst of saves: the latest state wins in at most two writes", async () => {
    const store = new RaceInProgressStore(file);
    const rename = vi.spyOn(fs, "rename");
    await Promise.all([1, 2, 3, 4, 5].map((km) => store.write(race({ remainingM: km * 1000 }))));
    expect((await store.read())?.resume.remainingM).toBe(5000);
    expect(rename.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("ignores a late save of a race already finished", async () => {
    const store = new RaceInProgressStore(file);
    await store.write(race());
    await store.clear(race().journal.date);
    await store.write(race({ remainingM: 1000 }));
    await expect(fs.access(file)).rejects.toThrow();
  });

  it("hands over a race left by the last session before a new one overwrites it", async () => {
    await new RaceInProgressStore(file).write(race());
    const replaced: unknown[] = [];
    const store = new RaceInProgressStore(file, async (previous) => {
      replaced.push(previous);
    });
    const next = race();
    next.journal = { ...next.journal, date: new Date(startedAtMs + 86_400_000).toISOString() };
    await store.write(next);
    await store.write(next);
    expect(replaced).toEqual([{ state: race() }]);
  });

  it("rejects a file that does not hold a resumable race", () => {
    expect(isRaceInProgress({ ...race(), version: 2 })).toBe(false);
    expect(isRaceInProgress({ ...race(), resume: { ...race().resume, session: { balanceJ: "full" } } })).toBe(false);
    expect(isRaceInProgress({ ...race(), journal: { date: "today" } })).toBe(false);
  });

  it("leaves the next race's file alone when an earlier race is settled late", async () => {
    const store = new RaceInProgressStore(file);
    await store.write(race());
    const next = race();
    next.journal.date = new Date(startedAtMs + 3600_000).toISOString();
    await store.write(next);
    await store.clear(race().journal.date);
    expect((await store.read())?.journal.date).toBe(next.journal.date);
    await store.clear(next.journal.date);
    expect(await store.read()).toBeUndefined();
  });

  it("tracks and flushes an in-flight clear before quitting", async () => {
    const store = new RaceInProgressStore(file);
    await store.write(race());
    expect(store.saving).toBe(false);

    let release!: () => void;
    const realRm = fs.rm.bind(fs);
    vi.spyOn(fs, "rm").mockImplementationOnce(async (target, options) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await realRm(target, options);
    });

    const clearing = store.clear(race().journal.date);
    expect(store.saving).toBe(true);
    let flushed = false;
    const flushing = store.flush().then(() => {
      flushed = true;
    });

    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    expect(flushed).toBe(false);
    release();
    await flushing;
    await clearing;
    expect(store.saving).toBe(false);
    await expect(fs.access(file)).rejects.toThrow();
  });

  it("keeps clear errors visible to callers while flush settles cleanly", async () => {
    const store = new RaceInProgressStore(file);
    await store.write(race());
    vi.spyOn(fs, "rm").mockRejectedValueOnce(new Error("permission denied"));

    const clearing = store.clear(race().journal.date);
    expect(store.saving).toBe(true);
    await expect(store.flush()).resolves.toBeUndefined();
    await expect(clearing).rejects.toThrow("permission denied");
    expect(store.saving).toBe(false);
  });
});

/** Writes the game's ride file: one record per second from the ride start, at 300 W, last written at its last record. */
async function writeRideFile(name: string, seconds: number, recording: boolean, startMs = rideStartMs): Promise<string> {
  const startS = startMs / 1000;
  const points = Array.from({ length: seconds + 1 }, (_, i) => ({ atS: startS + i, distanceM: 10 * i, power: 300 }));
  const full = path.join(activitiesDir, name);
  await fs.writeFile(full, fitFile(points, recording));
  const written = new Date(startMs + seconds * 1000);
  await fs.utimes(full, written, written);
  return full;
}

describe("race left by the last session", () => {
  it("offers to resume a race saved a few minutes ago", async () => {
    const store = new RaceInProgressStore(file);
    const state = race();
    await store.write(state);
    const pending = await pendingRace({ store, journalDir, activitiesDir, nowMs: state.savedAtMs + 3 * 60_000 });
    expect(pending).toEqual({ kind: "resumable", journal: state.journal, mode: "race", reason: "recent", savedAtMs: state.savedAtMs, remainingM: 14_200 });
  });

  it("offers an older race while the game still records its ride, with the distance ridden meanwhile", async () => {
    const store = new RaceInProgressStore(file);
    const state = race();
    await store.write(state);
    const nowMs = state.savedAtMs + 30 * 60_000;
    await writeRideFile("2026-12-07-17-59-00.fit", (nowMs - rideStartMs) / 1000 - 20, true);
    const pending = await pendingRace({ store, journalDir, activitiesDir, nowMs });
    expect(pending).toMatchObject({ kind: "resumable", reason: "game-file-growing" });
    // 30 000 m − 150 m learned correction − (ride distance − 1 500 m at the start).
    const rideM = ((nowMs - rideStartMs) / 1000 - 20) * 10;
    expect(pending?.kind === "resumable" && pending.remainingM).toBe(Math.max(0, 30_000 - 150 - (rideM - 1500)));
  });

  it("saves a race too old to resume to the journal as interrupted, with its exchanges and alerts", async () => {
    const store = new RaceInProgressStore(file);
    const state = race();
    await store.write(state);
    const pending = await pendingRace({ store, journalDir, activitiesDir, nowMs: state.savedAtMs + 3 * 3600_000 });
    const interrupted = { ...state.journal, interrupted: true };
    expect(pending).toEqual({ kind: "interrupted", journal: interrupted });
    await expect(listRaces(journalDir)).resolves.toEqual([interrupted]);
    await expect(fs.access(file)).rejects.toThrow();
    // Its partial summary stays out of the race history the coach reads.
    expect(raceRecords([interrupted])).toEqual([]);
    await expect(pendingRace({ store, journalDir, activitiesDir, nowMs: state.savedAtMs + 4 * 3600_000 })).resolves.toBeUndefined();
  });

  it("saves a race whose finish was crossed as finished, when only the press on Finish is missing", async () => {
    // Found the next day, then replaced by the next race of the evening.
    const store = new RaceInProgressStore(file);
    const state = race({ remainingM: 0 });
    await store.write(state);
    const pending = await pendingRace({ store, journalDir, activitiesDir, nowMs: state.savedAtMs + 15 * 3600_000 });
    expect(pending?.journal.interrupted).toBeUndefined();
    await expect(listRaces(journalDir)).resolves.toEqual([state.journal]);
    expect(raceRecords([state.journal])).toHaveLength(1);
    await expect(saveInterrupted({ state }, path.join(dir, "elsewhere"))).resolves.toEqual(state.journal);
  });

  it("saves a race it cannot resume (another format) as interrupted rather than lose it", async () => {
    await fs.writeFile(file, JSON.stringify({ ...race(), version: 99 }));
    const store = new RaceInProgressStore(file);
    const pending = await pendingRace({ store, journalDir, activitiesDir, nowMs: race().savedAtMs });
    expect(pending).toEqual({ kind: "interrupted", journal: { ...race().journal, interrupted: true } });
  });

  it("drops a stale demo race without touching the journal", async () => {
    const store = new RaceInProgressStore(file);
    const demo = race({ source: { kind: "demo", file: "ride.fit", speed: 60 } });
    demo.journal = { ...demo.journal, source: "replay ride.fit" };
    await store.write(demo);
    await expect(pendingRace({ store, journalDir, activitiesDir, nowMs: demo.savedAtMs + 3600_000 })).resolves.toBeUndefined();
    await expect(listRaces(journalDir)).resolves.toEqual([]);
    await expect(fs.access(file)).rejects.toThrow();
  });

  it("saves the race as finished, or discards it, on the rider's choice", async () => {
    const store = new RaceInProgressStore(file);
    await store.write(race());
    await expect(endPendingRace(store, journalDir, "save")).resolves.toEqual(race().journal);
    await expect(listRaces(journalDir)).resolves.toEqual([race().journal]);
    await expect(fs.access(file)).rejects.toThrow();

    const other = new RaceInProgressStore(path.join(dir, "other.json"));
    await other.write(race());
    await expect(endPendingRace(other, path.join(dir, "elsewhere"), "discard")).resolves.toBeUndefined();
    await expect(listRaces(path.join(dir, "elsewhere"))).resolves.toEqual([]);
  });

  it("never overwrites a finished journal when a stale autosave survives, and drops the stale file", async () => {
    const store = new RaceInProgressStore(file);
    const autosave = race();
    const finished: RaceJournal = {
      ...autosave.journal,
      summary: { ...autosave.journal.summary, durationS: 2400, minBalancePercent: 18 },
      note: "Final sprint worked.",
    };
    await saveRace(journalDir, finished);
    await store.write(autosave);

    await expect(pendingRace({ store, journalDir, activitiesDir, nowMs: autosave.savedAtMs + 3 * 3600_000 })).resolves.toBeUndefined();
    await expect(listRaces(journalDir)).resolves.toEqual([finished]);
    await expect(fs.access(file)).rejects.toThrow();

    await expect(saveInterrupted({ state: autosave }, journalDir)).resolves.toBeUndefined();
    await expect(listRaces(journalDir)).resolves.toEqual([finished]);

    await fs.writeFile(file, JSON.stringify({ ...autosave, version: 99 }));
    await expect(pendingRace({ store: new RaceInProgressStore(file), journalDir, activitiesDir, nowMs: autosave.savedAtMs })).resolves.toBeUndefined();
    await expect(listRaces(journalDir)).resolves.toEqual([finished]);
    await expect(fs.access(file)).rejects.toThrow();

    const leftover = new RaceInProgressStore(file);
    await leftover.write(autosave);
    await expect(endPendingRace(leftover, journalDir, "save")).resolves.toBeUndefined();
    await expect(listRaces(journalDir)).resolves.toEqual([finished]);
    await expect(fs.access(file)).rejects.toThrow();
  });
});

describe("power recorded while the app was closed", () => {
  it("comes from the game's ride file of the race, after the reserve was saved", async () => {
    const store = new RaceInProgressStore(file);
    const state = race();
    await store.write(state);
    const seconds = (state.savedAtMs + 120_000 - rideStartMs) / 1000;
    await writeRideFile("2026-12-07-17-59-00.fit", seconds, true);
    // Another ride, started later, is not taken for it.
    await writeRideFile("2026-12-07-18-30-00.fit", 60, true, rideStartMs + 3600_000);
    const resumed = await resumeRace(store, activitiesDir);
    expect(resumed?.state).toEqual(state);
    const samples = resumed && "samples" in resumed.gap ? resumed.gap.samples : [];
    expect(samples[0]?.atMs).toBeGreaterThan(state.resume.balanceAtMs ?? 0);
    expect(samples.at(-1)).toEqual({ atMs: state.savedAtMs + 120_000, power: 300 });
    expect(samples).toHaveLength(121);
  });

  it("says why when there is none", async () => {
    const store = new RaceInProgressStore(file);
    await store.write(race());
    await expect(resumeRace(store, activitiesDir)).resolves.toMatchObject({ gap: { unavailable: "no-game-file" } });
    const damaged = path.join(activitiesDir, "2026-12-07-17-59-00.fit");
    await fs.writeFile(damaged, "not a fit file");
    await fs.utimes(damaged, new Date(startedAtMs + 60_000), new Date(startedAtMs + 60_000));
    await expect(resumeRace(store, activitiesDir)).resolves.toMatchObject({ gap: { unavailable: "unreadable" } });
    await store.write(race({ rideStartMs: undefined }));
    await expect(findGameRide(activitiesDir, undefined, 0)).resolves.toBeUndefined();
    await expect(resumeRace(store, activitiesDir)).resolves.toMatchObject({ gap: { unavailable: "no-game-file" } });
  });
});
