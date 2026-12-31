import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importFitFiles, renameImportedFits } from "../app/main/fitImport";
import { findGameRide } from "../app/main/raceInProgress";
import { hasValidCrc, parseFitDetailed } from "../src/history/fit";
import { recordedPower } from "../src/race/resume";
import { LiveReadings } from "../src/sensors/liveReadings";
import { exportedRide, fitFile, tooHeavy } from "./fixtures/fitFile";

const START_S = Date.UTC(2026, 10, 20, 18) / 1000;
const steady = (seconds: number, power: number | undefined = 200) => Array.from({ length: seconds }, () => power);
const ride = (power = 200) => exportedRide({ startS: START_S, powers: steady(60, power) });
const stored = (content: Buffer) => `${createHash("sha256").update(content).digest("hex")}.fit`;

let root: string;
let importDir: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "borduro-import-"));
  importDir = path.join(root, "imported-fits");
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

const save = async (name: string, content: Buffer | string) => {
  const file = path.join(root, name);
  await fs.writeFile(file, content);
  return file;
};
const saveOld = async (files: Record<string, Buffer | string>) => {
  await fs.mkdir(importDir, { recursive: true });
  for (const [name, content] of Object.entries(files)) await fs.writeFile(path.join(importDir, name), content);
};
const names = async () => (await fs.readdir(importDir).catch(() => [])).sort();
const importOne = async (content: Buffer) => importFitFiles([await save("activity.fit", content)], importDir);

describe("import of .fit files", () => {
  it("stores a ride under the SHA-256 of its bytes, once whatever its name", async () => {
    const content = ride();
    const files = [await save("activity.fit", content), await save("morning.FIT", content)];
    const { imported, alreadyImported, refused } = await importFitFiles(files, importDir);
    expect(imported.map((r) => `${r.hash}.fit`)).toEqual([stored(content)]);
    expect(alreadyImported).toEqual(["morning.FIT"]);
    expect(refused).toEqual([]);
    expect(await names()).toEqual([stored(content)]);
    expect(await fs.readFile(path.join(importDir, stored(content)))).toEqual(content);
  });

  it("writes nothing when the same file is imported again", async () => {
    const content = ride();
    await importOne(content);
    const before = await fs.stat(path.join(importDir, stored(content)));
    expect(await importOne(content)).toEqual({ imported: [], alreadyImported: ["activity.fit"], refused: [] });
    expect(await names()).toEqual([stored(content)]);
    expect((await fs.stat(path.join(importDir, stored(content)))).mtimeMs).toBe(before.mtimeMs);
  });

  it("answers for each file in the order chosen, and one refused does not stop the others", async () => {
    const good = [ride(200), ride(210)] as const;
    const files = [
      await save("notes.txt", good[0]),
      await save("first.fit", good[0]),
      await save("heavy.fit", tooHeavy(fitFile([{ atS: START_S, distanceM: 0, power: 200 }], false))),
      await save("damaged.fit", Buffer.alloc(12_000, 0x41)),
      await save("cut.fit", good[0].subarray(0, -20)),
      await save("untimed.fit", exportedRide({ startS: START_S, powers: steady(60), untimed: true })),
      await save("second.fit", good[1]),
    ];
    const { imported, refused } = await importFitFiles(files, importDir);
    expect(imported.map((r) => `${r.hash}.fit`)).toEqual(good.map(stored));
    expect(refused).toEqual([
      { file: "notes.txt", reason: "extension" },
      { file: "heavy.fit", reason: "too-heavy" },
      { file: "damaged.fit", reason: "unreadable" },
      { file: "cut.fit", reason: "unreadable" },
      { file: "untimed.fit", reason: "no-records" },
    ]);
    expect(await names()).toEqual(good.map(stored).sort());
  });

  it("refuses a heavy file also when it declares no size, and a file that is gone", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const heavy = tooHeavy(fitFile([{ atS: START_S, distanceM: 0, power: 200 }], false));
    heavy.writeUInt32LE(0, 4);
    const { refused } = await importFitFiles([await save("heavy.fit", heavy), path.join(root, "gone.fit")], importDir);
    expect(refused).toEqual([{ file: "heavy.fit", reason: "too-heavy" }, { file: "gone.fit", reason: "unreadable" }]);
    expect(await names()).toEqual([]);
  });

  it("measures the elapsed time in the records of every file, and reads the start and timer in the session message if any", async () => {
    const powers = steady(60);
    const session = { startS: START_S - 5, elapsedS: 90, timerS: 70 };
    const [withSession, without, wrongClock] = [
      await importOne(exportedRide({ startS: START_S, powers, session })),
      await importOne(exportedRide({ startS: START_S, powers })),
      await importOne(exportedRide({ startS: START_S, powers, session: { ...session, startS: 631_065_610 } })),
    ];
    expect(withSession.imported[0]).toMatchObject({ startMs: (START_S - 5) * 1000, elapsedS: 59, timerS: 70, hasPower: true, warnings: [] });
    expect(without.imported[0]).toMatchObject({ startMs: START_S * 1000, elapsedS: 59, hasPower: true, warnings: [] });
    expect(without.imported[0]).not.toHaveProperty("timerS");
    expect(without.imported[0]?.summary).toMatchObject({ startMs: START_S * 1000, durationS: 60, avgPowerW: 200 });
    expect(wrongClock.imported[0]).toMatchObject({ startMs: START_S * 1000, elapsedS: 59, timerS: 70 });
  });

  it("imports a ride without power", async () => {
    const { imported } = await importOne(exportedRide({ startS: START_S, powers: Array.from({ length: 60 }, () => undefined) }));
    expect(imported).toMatchObject([{ startMs: START_S * 1000, elapsedS: 59, hasPower: false, warnings: [] }]);
    expect(imported[0]?.summary).toBeUndefined();
  });

  it("imports a file with a wrong checksum, and says so", async () => {
    const content = exportedRide({ startS: START_S, powers: steady(60), wrongCrc: true });
    expect((await importOne(content)).imported).toMatchObject([{ hasPower: true, warnings: ["crc"] }]);
    expect(await names()).toEqual([stored(content)]);
    expect([hasValidCrc(ride()), hasValidCrc(content), hasValidCrc(ride().subarray(0, -1)), hasValidCrc(Buffer.alloc(3))]).toEqual([true, false, false, false]);
  });
});

describe("rides imported under their original name", () => {
  it("take the name of their hash, twins become one, and a second run changes nothing", async () => {
    const [one, two] = [ride(200), ride(210)];
    await saveOld({ "activity.fit": one, "activity (2).fit": two, "Morning.FIT": one, "damaged.fit": "not a ride", "notes.txt": "notes" });
    const after = [stored(one), stored(two), stored(Buffer.from("not a ride")), "notes.txt"].sort();
    await renameImportedFits(importDir);
    expect(await names()).toEqual(after);
    expect(await fs.readFile(path.join(importDir, stored(one)))).toEqual(one);

    const rename = vi.spyOn(fs, "rename");
    await renameImportedFits(importDir);
    expect(rename).not.toHaveBeenCalled();
    expect(await names()).toEqual(after);
  });

  it("removes the old file when the ride is already stored under its hash", async () => {
    const one = ride();
    await saveOld({ "activity.fit": one, [stored(one)]: one });
    await renameImportedFits(importDir);
    expect(await names()).toEqual([stored(one)]);
    expect(await fs.readFile(path.join(importDir, stored(one)))).toEqual(one);
  });

  it("finishes at the next start what a failure interrupted, without stopping the app", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const [one, two] = [ride(200), ride(210)];
    await saveOld({ "a.fit": one, "b.fit": two });
    vi.spyOn(fs, "rename").mockRejectedValueOnce(Object.assign(new Error("disk"), { code: "EIO" }));
    await renameImportedFits(importDir);
    expect(log).toHaveBeenCalledOnce();
    const halfway = await names();
    expect(halfway).toHaveLength(2);
    expect(halfway.filter((name) => ["a.fit", "b.fit"].includes(name))).toHaveLength(1);
    await renameImportedFits(importDir);
    expect(await names()).toEqual([stored(one), stored(two)].sort());
  });

  it("does nothing without a folder of imported rides", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await renameImportedFits(importDir);
    expect(log).not.toHaveBeenCalled();
  });

  it("leaves a folder alone, and a ride whose new name is taken by one", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const one = ride();
    await saveOld({ "activity.fit": one });
    await fs.mkdir(path.join(importDir, "folder.fit"));
    await fs.mkdir(path.join(importDir, stored(one)));
    await renameImportedFits(importDir);
    expect(await names()).toEqual(["activity.fit", "folder.fit", stored(one)].sort());
  });

  // Windows only lets an administrator make one.
  it.skipIf(process.platform === "win32")("leaves a symbolic link alone", async () => {
    const target = await save("elsewhere.fit", ride());
    await saveOld({});
    await fs.symlink(target, path.join(importDir, "link.fit"));
    await renameImportedFits(importDir);
    expect(await names()).toEqual(["link.fit"]);
    expect(await fs.readlink(path.join(importDir, "link.fit"))).toBe(target);
  });
});

describe("a power of -2 W", () => {
  it("counts as 0 W in live readings, in the resume from the recorded file and in the import", async () => {
    const readings = new LiveReadings();
    readings.set("power", -2, 0);
    expect(readings.get("power", 0).value).toBe(0);

    const content = exportedRide({ startS: START_S, powers: [300, -2, -51, 300] });
    expect((await parseFitDetailed(content)).samples.map(({ t, power }) => [t, power])).toEqual([[0, 300], [1, 0], [3, 300]]);

    await save("2026-11-20-18-00-00.fit", content);
    const game = await findGameRide(root, START_S * 1000, 0);
    if (typeof game !== "object") throw new Error("Ride not found");
    expect(recordedPower(game.samples, 0, Infinity).map((s) => s.power)).toEqual([300, 0, 300]);

    const { imported } = await importOne(content);
    expect(imported[0]?.summary).toMatchObject({ durationS: 3, avgPowerW: 200 });
  });
});
