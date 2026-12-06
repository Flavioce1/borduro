import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { computeProfile, importFitFiles } from "../app/main/history";
import { setLanguage } from "../app/shared/i18n";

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
    await fs.writeFile(cacheFile, JSON.stringify({ [`${dir}:${name}`]: { sizeBytes: stat.size, mtimeMs: stat.mtimeMs, curve, stats } }));

    const res = await computeProfile(dir, { cacheFile, nowMs: Date.UTC(2026, 11, 1) });
    expect(res.rides).toBe(1);
    expect(res.skipped).toBe(0);
    expect(res.rideStats).toEqual([stats]);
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
});
