import nodeFs from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeProfile, importFitFiles, listImportedRides, listRides } from "../app/main/history";
import { setLanguage } from "../app/shared/i18n";
import type { StravaRide } from "../src/strava/activities";
import { fitFile } from "./fixtures/fitFile";

const dirs: string[] = [];
afterEach(async () => {
  setLanguage("en");
  await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { force: true, recursive: true })));
});

describe("computeProfile (cache and FIT error tolerance)", () => {
  it("reports an empty rides folder in the app language", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coach-history-empty-"));
    dirs.push(dir);
    await expect(computeProfile(dir)).rejects.toThrow(`No rides found in ${dir}.`);
    setLanguage("fr");
    await expect(computeProfile(dir)).rejects.toThrow(`Aucune sortie trouvée dans ${dir}.`);
  });

  it("skips a corrupt FIT file when other rides are cached and reports how many were skipped", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coach-history-"));
    dirs.push(dir);
    const goodName = "2026-11-20-18-00-00.fit";
    const badName = "2026-11-25-18-00-00.fit";
    const goodPath = path.join(dir, goodName);
    const badPath = path.join(dir, badName);

    await fs.writeFile(goodPath, Buffer.alloc(12_000, 0x41));
    await fs.writeFile(badPath, Buffer.alloc(12_000, 0x42));
    const goodStat = await fs.stat(goodPath);

    const cacheFile = path.join(dir, "fit-cache.json");
    const sampleCurve = [
      { windowS: 5, watts: 800 },
      { windowS: 60, watts: 420 },
      { windowS: 300, watts: 320 },
      { windowS: 1200, watts: 260 },
    ];
    await fs.writeFile(
      cacheFile,
      JSON.stringify({
        [`${dir}:${goodName}`]: {
          sizeBytes: goodStat.size,
          mtimeMs: goodStat.mtimeMs,
          curve: sampleCurve,
        },
      }),
    );

    const res = await computeProfile(dir, {
      safety: 0.95,
      windowDays: 90,
      cacheFile,
      nowMs: Date.UTC(2026, 11, 1),
    });
    expect(res.rides).toBe(1);
    expect(res.skipped).toBe(1);
    expect(res.windowDays).toBe(90);
    expect(res.usedAllHistory).toBe(false);
    expect(res.model.cp).toBeGreaterThan(200);
  });

  it("reuses the ride aggregates kept in the cache, without reading the file again", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coach-history-stats-"));
    dirs.push(dir);
    const name = "2026-11-20-18-00-00.fit";
    // Not a FIT file: the only way to get a ride from it is the cache.
    await fs.writeFile(path.join(dir, name), Buffer.alloc(12_000, 0x41));
    const stat = await fs.stat(path.join(dir, name));
    const curve = [
      { windowS: 300, watts: 320 },
      { windowS: 1200, watts: 260 },
    ];
    const stats = { startMs: Date.UTC(2026, 10, 20, 17), durationS: 3600, workKJ: 800, npW: 240, curve };
    const cacheFile = path.join(dir, "fit-cache.json");
    await fs.writeFile(cacheFile, JSON.stringify({ [`${dir}:${name}`]: { sizeBytes: stat.size, mtimeMs: stat.mtimeMs, curve, stats, statsV: 2 } }));

    const res = await computeProfile(dir, { cacheFile, nowMs: Date.UTC(2026, 11, 1) });
    expect(res.rides).toBe(1);
    expect(res.skipped).toBe(0);
    expect(res.rideStats).toEqual([stats]);
  });

  it("computes the aggregates of an older cache again, and keeps them when the file can no longer be read", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coach-history-version-"));
    dirs.push(dir);
    const names = ["2026-11-20-18-00-00.fit", "2026-11-22-18-00-00.fit"];
    for (const [i, name] of names.entries()) {
      const startS = Date.UTC(2026, 10, 20 + 2 * i, 17) / 1000;
      // 5 minutes above the rest, for a critical power.
      const points = Array.from({ length: 1500 }, (_, t) => ({ atS: startS + t, distanceM: 10 * t, power: t < 300 ? 300 : 240 }));
      await fs.writeFile(path.join(dir, name), fitFile(points, false));
    }
    const cacheFile = path.join(dir, "fit-cache.json");
    const options = { cacheFile, windowDays: 0 };
    const fresh = await computeProfile(dir, options);
    expect(fresh.rideStats.map((s) => s.npW)).toEqual([fresh.rideStats[0]?.npW, fresh.rideStats[0]?.npW]);

    type Entry = { stats: { npW: number }; statsV?: number; sizeBytes: number; mtimeMs: number };
    const cache = JSON.parse(await fs.readFile(cacheFile, "utf8")) as Record<string, Entry>;
    for (const entry of Object.values(cache)) {
      delete entry.statsV;
      entry.stats.npW = 1;
    }
    const damaged = path.join(dir, names[0] as string);
    const entry = cache[`${dir}:${names[0]}`] as Entry;
    await fs.writeFile(damaged, Buffer.alloc(entry.sizeBytes, 0x41));
    entry.mtimeMs = (await fs.stat(damaged)).mtimeMs;
    await fs.writeFile(cacheFile, JSON.stringify(cache));

    const again = await computeProfile(dir, options);
    expect(again.rides).toBe(2);
    expect(again.rideStats.map((s) => s.npW).sort()).toEqual([1, fresh.rideStats[0]?.npW].sort());
  });

  it("falls back to the full history when no ride falls within the last 90 days", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coach-history-old-"));
    dirs.push(dir);
    const oldName = "2025-01-10-18-00-00.fit";
    const oldPath = path.join(dir, oldName);
    await fs.writeFile(oldPath, Buffer.alloc(12_000, 0x41));
    const oldStat = await fs.stat(oldPath);

    const cacheFile = path.join(dir, "fit-cache.json");
    await fs.writeFile(
      cacheFile,
      JSON.stringify({
        [`${dir}:${oldName}`]: {
          sizeBytes: oldStat.size,
          mtimeMs: oldStat.mtimeMs,
          curve: [
            { windowS: 5, watts: 750 },
            { windowS: 60, watts: 400 },
            { windowS: 300, watts: 300 },
            { windowS: 1200, watts: 250 },
          ],
        },
      }),
    );

    const res = await computeProfile(dir, {
      safety: 0.95,
      windowDays: 90,
      cacheFile,
      nowMs: Date.UTC(2026, 11, 1),
    });
    expect(res.rides).toBe(1);
    expect(res.usedAllHistory).toBe(true);
    expect(res.windowDays).toBe(90);
  });

  it("imports external .fit files (Garmin / Strava) and merges them into the profile", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coach-history-import-"));
    dirs.push(dir);
    const zwiftDir = path.join(dir, "zwift");
    const garminSrc = path.join(dir, "garmin-src");
    const importDir = path.join(dir, "imported");
    await fs.mkdir(zwiftDir, { recursive: true });
    await fs.mkdir(garminSrc, { recursive: true });

    const garminFile = path.join(garminSrc, "2026-11-28-garmin.fit");
    const ignoredTxt = path.join(garminSrc, "notes.txt");
    await fs.writeFile(garminFile, Buffer.alloc(12_000, 0x41));
    await fs.writeFile(ignoredTxt, "ignore");

    const count = await importFitFiles([garminFile, ignoredTxt], importDir);
    expect(count).toBe(1);

    const importedStat = await fs.stat(path.join(importDir, "2026-11-28-garmin.fit"));
    const cacheFile = path.join(dir, "fit-cache.json");
    await fs.writeFile(
      cacheFile,
      JSON.stringify({
        [`${importDir}:2026-11-28-garmin.fit`]: {
          sizeBytes: importedStat.size,
          mtimeMs: importedStat.mtimeMs,
          curve: [
            { windowS: 5, watts: 900 },
            { windowS: 60, watts: 460 },
            { windowS: 300, watts: 340 },
            { windowS: 1200, watts: 280 },
          ],
        },
      }),
    );

    const res = await computeProfile(zwiftDir, {
      safety: 0.95,
      windowDays: 90,
      extraDirs: [importDir],
      cacheFile,
      nowMs: Date.UTC(2026, 11, 1),
    });
    expect(res.rides).toBe(1);
    expect(res.importedRides).toBe(1);
    expect(res.model.cp).toBeGreaterThan(220);
  });

  /** A 25-minute ride as a FIT file: `hard` watts for 5 minutes, then `steady`. */
  const rideFile = (startMs: number, hard: number, steady: number, strayFirst = false) =>
    fitFile(
      [
        ...(strayFirst ? [{ atS: 631_065_610, distanceM: 0, power: steady }] : []),
        ...Array.from({ length: 1500 }, (_, i) => ({ atS: Math.floor(startMs / 1000) + i, distanceM: i * 10, power: i < 300 ? hard : steady })),
      ],
      false,
    );
  const setup = async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coach-history-dates-"));
    dirs.push(dir);
    const [zwiftDir, downloads, importDir] = ["zwift", "downloads", "imported"].map((n) => path.join(dir, n)) as [string, string, string];
    await fs.mkdir(zwiftDir);
    await fs.mkdir(downloads);
    return { zwiftDir, downloads, importDir, cacheFile: path.join(dir, "fit-cache.json") };
  };

  it("adds the rides the game left in its former folder, once each and dated like its own", async () => {
    const { zwiftDir, cacheFile } = await setup();
    const formerDir = path.join(path.dirname(zwiftDir), "former");
    await fs.mkdir(formerDir);
    const now = Date.now();
    const ride = (daysAgo: number) => {
      const start = new Date(now - daysAgo * 86_400_000);
      return { name: `${start.toISOString().slice(0, 19).replace(/[T:]/g, "-")}.fit`, bytes: rideFile(start.getTime(), 330, 240) };
    };
    const [recent, both, old] = [ride(3), ride(20), ride(40)] as const;
    await fs.writeFile(path.join(zwiftDir, recent.name), recent.bytes);
    for (const dir of [zwiftDir, formerDir]) await fs.writeFile(path.join(dir, both.name), both.bytes);
    await fs.writeFile(path.join(formerDir, old.name), old.bytes);

    const alone = await computeProfile(zwiftDir, { cacheFile, windowDays: 90 });
    expect(alone.rides).toBe(2);
    const all = await computeProfile(zwiftDir, { cacheFile, windowDays: 90, earlierDirs: [formerDir] });
    expect(all).toMatchObject({ rides: 3, importedRides: 0 });
    expect(all.rideStats).toHaveLength(3);
    // The folder used now is still empty: the former rides are enough.
    await fs.mkdir(path.join(path.dirname(zwiftDir), "empty"));
    const former = await computeProfile(path.join(path.dirname(zwiftDir), "empty"), { windowDays: 90, earlierDirs: [formerDir] });
    expect(former.rides).toBe(2);
  });

  it("leaves out a ride the game never finished, without opening old files to list them", async () => {
    const { zwiftDir } = await setup();
    const startMs = Date.UTC(2026, 10, 20, 18);
    const names = ["2026-11-20-18-00-00.fit", "2026-11-22-18-00-00.fit"] as const;
    const saved = rideFile(startMs, 330, 240);
    // The header of a ride never saved: no data size yet.
    const unfinished = Buffer.from(saved);
    unfinished.writeUInt32LE(0, 4);
    await fs.writeFile(path.join(zwiftDir, names[0]), saved);
    await fs.writeFile(path.join(zwiftDir, names[1]), unfinished);
    expect(listRides(zwiftDir).map((ride) => ride.file)).toEqual([names[0]]);

    for (const name of names) await fs.utimes(path.join(zwiftDir, name), startMs / 1000, startMs / 1000);
    const open = vi.spyOn(nodeFs, "openSync");
    expect(listRides(zwiftDir)).toHaveLength(2);
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
    expect((await computeProfile(zwiftDir)).rides).toBe(1);
  });

  it("counts an imported effort of a few minutes, which holds in a small file", async () => {
    const { zwiftDir, downloads, importDir } = await setup();
    const startMs = Date.now() - 2 * 86_400_000;
    const alone = path.join(downloads, "five-minutes.fit");
    await fs.writeFile(alone, fitFile(Array.from({ length: 300 }, (_, i) => ({ atS: Math.floor(startMs / 1000) + i, distanceM: i * 10, power: 330 })), false));
    const long = path.join(downloads, "twenty-minutes.fit");
    await fs.writeFile(long, rideFile(startMs - 86_400_000, 260, 240));
    expect(await importFitFiles([alone, long], importDir)).toBe(2);
    expect(listImportedRides(importDir)).toHaveLength(2);
    const { rides, curve } = await computeProfile(zwiftDir, { extraDirs: [importDir] });
    expect(rides).toBe(2);
    expect(curve.find((point) => point.windowS === 300)?.watts).toBe(330);
    // In the game's folder, a file this small is a ride opened and closed.
    await fs.copyFile(alone, path.join(zwiftDir, "2026-11-20-18-00-00.fit"));
    expect(listRides(zwiftDir)).toHaveLength(0);
  });

  it("dates an imported ride by its content, not by the day it was copied", async () => {
    const { zwiftDir, downloads, importDir, cacheFile } = await setup();
    const now = Date.now();
    const recent = new Date(now - 5 * 86_400_000);
    await fs.writeFile(path.join(zwiftDir, `${recent.toISOString().slice(0, 10)}-10-00-00.fit`), rideFile(recent.getTime(), 240, 205));
    const options = { safety: 0.95, windowDays: 90, extraDirs: [importDir], cacheFile };
    const before = await computeProfile(zwiftDir, options);

    const old = path.join(downloads, "7654321_ACTIVITY.fit");
    await fs.writeFile(old, rideFile(Date.UTC(2021, 4, 1), 380, 310));
    expect(await importFitFiles([old], importDir)).toBe(1);
    // Read once from the file, then from the cache.
    for (let i = 0; i < 2; i++) {
      const after = await computeProfile(zwiftDir, options);
      expect(after.rides).toBe(1);
      expect(after.model).toEqual(before.model);
    }
  });

  it("says what imported rides lack for a profile, in the app language", async () => {
    const { zwiftDir, downloads, importDir } = await setup();
    const file = path.join(downloads, "outdoor.fit");
    // What a bike computer writes without a power meter.
    await fs.writeFile(file, rideFile(Date.now() - 86_400_000, 0xffff, 0xffff));
    expect(await importFitFiles([file], importDir)).toBe(1);
    const profile = () => computeProfile(zwiftDir, { windowDays: 90, extraDirs: [importDir] });
    await expect(profile()).rejects.toThrow("No profile yet: it needs a ride with power, at least 20 minutes long, 5 of them harder.");
    setLanguage("fr");
    await expect(profile()).rejects.toThrow("il faut une sortie avec puissance d’au moins 20 minutes, dont 5 plus dures.");
  });

  it("names the folder of the imported files it cannot read, not the game's", async () => {
    const { zwiftDir, downloads, importDir } = await setup();
    const file = path.join(downloads, "damaged.fit");
    await fs.writeFile(file, Buffer.alloc(12_000, 0x41));
    expect(await importFitFiles([file], importDir)).toBe(1);
    await expect(computeProfile(zwiftDir, { extraDirs: [importDir] })).rejects.toThrow(`No usable rides in ${importDir} (1 unreadable file).`);
  });

  it("does not count an imported ride again when it is also on Strava", async () => {
    const { zwiftDir, downloads, importDir } = await setup();
    const startMs = Date.now() - 5 * 86_400_000;
    const file = path.join(downloads, "activity.fit");
    await fs.writeFile(file, rideFile(startMs, 300, 250));
    await importFitFiles([file], importDir);
    const onStrava: StravaRide = {
      id: "1", name: "Morning ride", startMs, startLocalMs: startMs + 2 * 3_600_000, distanceKm: 15, movingMin: 25, virtual: false, measuredPower: true,
      curve: [{ windowS: 300, watts: 300 }, { windowS: 1200, watts: 250 }], complete: true,
    };
    const res = await computeProfile(zwiftDir, { extraDirs: [importDir], stravaRides: [onStrava] });
    expect(res).toMatchObject({ rides: 1, importedRides: 1, stravaRides: 0 });
    expect(res.rideStats).toHaveLength(1);
  });

  it("counts the training of a Zwift ride once when its file is also imported", async () => {
    const { zwiftDir, downloads, importDir, cacheFile } = await setup();
    const startMs = Date.now() - 5 * 86_400_000;
    await fs.writeFile(path.join(zwiftDir, `${new Date(startMs).toISOString().slice(0, 10)}-10-00-00.fit`), rideFile(startMs, 300, 250));
    const copy = path.join(downloads, "from-strava.fit");
    await fs.writeFile(copy, rideFile(startMs + 2000, 300, 250));
    await importFitFiles([copy], importDir);
    // Read once from the files, then from the cache.
    for (let i = 0; i < 2; i++) {
      expect((await computeProfile(zwiftDir, { extraDirs: [importDir], cacheFile })).rideStats).toHaveLength(1);
    }
  });

  it("keeps two different rides that share a file name, and one copy of the same ride", async () => {
    const { zwiftDir, downloads, importDir } = await setup();
    const paths: string[] = [];
    for (const [i, day] of [3, 4].entries()) {
      const folder = path.join(downloads, String(i));
      await fs.mkdir(folder);
      const file = path.join(folder, "activity.fit");
      await fs.writeFile(file, rideFile(Date.now() - day * 86_400_000, 300 + i, 250));
      paths.push(file);
    }
    expect(await importFitFiles(paths, importDir)).toBe(2);
    expect(await importFitFiles(paths, importDir)).toBe(2);
    expect((await fs.readdir(importDir)).sort()).toEqual(["activity (2).fit", "activity.fit"]);
    expect((await computeProfile(zwiftDir, { extraDirs: [importDir] })).rides).toBe(2);
  });

  describe("with powers typed by the rider", () => {
    const now = Date.UTC(2026, 11, 1);
    const typed = (daysAgo: number, best5min = 320, best20min = 270) => ({ best5min, best20min, typedAtMs: now - daysAgo * 86_400_000 });
    const options = { safety: 1, windowDays: 90, nowMs: now };
    const saveRide = (dir: string, daysAgo: number, hard: number, steady: number) => {
      const start = now - daysAgo * 86_400_000;
      return fs.writeFile(path.join(dir, `${new Date(start).toISOString().slice(0, 10)}-10-00-00.fit`), rideFile(start, hard, steady));
    };

    it("makes a profile without any ride, and draws nothing that was not ridden", async () => {
      const { zwiftDir } = await setup();
      const res = await computeProfile(zwiftDir, { ...options, safety: 0.95, typedBests: typed(0) });
      expect(res).toMatchObject({ curve: [], rides: 0, usedAllHistory: false, rideStats: [], typed: typed(0) });
      // The same safety margin as on a ride: 304 and 256.5 W.
      expect(res.model.cp).toBeCloseTo(256.5 - (304 - 256.5) / 3, 5);
      expect(res.model.wPrime).toBeCloseTo((304 - 256.5) * 400, 5);
      // A folder with nothing readable in it is no obstacle either.
      await fs.writeFile(path.join(zwiftDir, "2026-11-20-18-00-00.fit"), Buffer.alloc(12_000, 0x42));
      expect(await computeProfile(zwiftDir, { ...options, typedBests: typed(0) })).toMatchObject({ rides: 0, skipped: 1 });
    });

    it("makes the profile when the rides cannot give one: no power meter, or too short", async () => {
      const { zwiftDir, downloads, importDir } = await setup();
      const start = now - 5 * 86_400_000;
      const profile = (typedBests?: ReturnType<typeof typed>) => computeProfile(zwiftDir, { ...options, extraDirs: [importDir], typedBests });
      const add = async (name: string, content: Buffer) => {
        await fs.writeFile(path.join(downloads, name), content);
        expect(await importFitFiles([path.join(downloads, name)], importDir)).toBe(1);
        await expect(profile()).rejects.toThrow();
      };
      // What a bike computer writes without a power meter.
      await add("outdoor.fit", rideFile(start, 0xffff, 0xffff));
      const alone = await profile(typed(0));
      expect(alone).toMatchObject({ curve: [], typed: typed(0), usedAllHistory: false });
      // 17 minutes on a trainer, under the powers typed.
      await add("short.fit", fitFile(Array.from({ length: 1020 }, (_, i) => ({ atS: Math.floor(start / 1000) + i, distanceM: i * 10, power: 220 })), false));
      const both = await profile(typed(0));
      expect(both).toMatchObject({ model: alone.model, typed: typed(0), usedAllHistory: false });
      expect(both.curve.map((point) => point.windowS)).toEqual([5, 60, 300]);
    });

    it("keeps the better of each power, and says which ones were typed", async () => {
      const { zwiftDir } = await setup();
      await saveRide(zwiftDir, 5, 340, 240);
      const alone = await computeProfile(zwiftDir, options);
      const best20 = alone.curve.find((point) => point.windowS === 1200)?.watts as number;
      expect(alone).not.toHaveProperty("typed");

      const both = await computeProfile(zwiftDir, { ...options, typedBests: typed(10, 320, 300) });
      expect(both.typed).toEqual({ best20min: 300, typedAtMs: typed(10).typedAtMs });
      expect(both.model.wPrime).toBeCloseTo(40 * 400, 5);
      expect(both.curve).toEqual(alone.curve);
      expect(both.rides).toBe(1);
      // Typed under what was ridden: they change nothing.
      const under = await computeProfile(zwiftDir, { ...options, typedBests: typed(10, 339, best20 - 1) });
      expect(under).not.toHaveProperty("typed");
      expect(under.model).toEqual(alone.model);
    });

    it("lets them leave the period like a ride of the day they were typed", async () => {
      const { zwiftDir } = await setup();
      const last = await computeProfile(zwiftDir, { ...options, typedBests: typed(91) });
      // Nothing more recent: like old rides, they still count.
      expect(last).toMatchObject({ typed: typed(91), usedAllHistory: true });
      await saveRide(zwiftDir, 5, 300, 240);
      expect((await computeProfile(zwiftDir, { ...options, typedBests: typed(89) })).typed).toEqual(typed(89));
      const after = await computeProfile(zwiftDir, { ...options, typedBests: typed(91) });
      expect(after).not.toHaveProperty("typed");
      expect(after).toMatchObject({ rides: 1, usedAllHistory: false });
      // The whole history was asked for: they stay.
      expect((await computeProfile(zwiftDir, { ...options, windowDays: 0, typedBests: typed(400) })).typed).toEqual(typed(400));
    });
  });

  it("reads a ride whose first record was written before the device knew the date", async () => {
    const { zwiftDir } = await setup();
    const startMs = Date.now() - 5 * 86_400_000;
    await fs.writeFile(path.join(zwiftDir, "2026-01-01-10-00-00.fit"), rideFile(startMs, 320, 260, true));
    const res = await computeProfile(zwiftDir);
    expect(res).toMatchObject({ rides: 1, skipped: 0 });
    expect(res.rideStats[0]?.startMs).toBe(Math.floor(startMs / 1000) * 1000);
  });
});
