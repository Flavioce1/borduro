import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { importFitFiles } from "../app/main/fitImport";
import { computeProfile } from "../app/main/history";
import { checkFitWeight, parseFitDetailed } from "../src/history/fit";
import { fitFile, tooHeavy } from "./fixtures/fitFile";

const START_S = Date.UTC(2026, 10, 20, 18) / 1000;
const ride = (seconds: number) =>
  fitFile(
    Array.from({ length: seconds }, (_, i) => ({ atS: START_S + i, distanceM: i * 10, power: i < 300 ? 300 : 240 })),
    false,
  );

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { force: true, recursive: true })));
});
async function folders(): Promise<{ zwiftDir: string; downloads: string; importDir: string }> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coach-weight-"));
  dirs.push(dir);
  const [zwiftDir, downloads, importDir] = ["zwift", "downloads", "imported"].map((n) => path.join(dir, n)) as [string, string, string];
  await fs.mkdir(zwiftDir);
  await fs.mkdir(downloads);
  return { zwiftDir, downloads, importDir };
}

describe("weight of a ride file", () => {
  it("reads a whole day recorded every second", async () => {
    const { samples } = await parseFitDetailed(ride(86_400));
    expect(samples).toHaveLength(86_400);
  });

  it("refuses a file that asks for far more work than a ride, before parsing it", async () => {
    const file = tooHeavy(ride(1500));
    expect(file.length).toBeLessThan(100_000);
    await expect(parseFitDetailed(file)).rejects.toThrow("too heavy");
  });

  it("refuses a file larger than any ride", () => {
    expect(() => checkFitWeight(Buffer.alloc(33 * 1024 * 1024))).toThrow("too large");
  });

  it("does not copy such a file into the imported rides", async () => {
    const { downloads, importDir } = await folders();
    const [good, heavy] = [path.join(downloads, "good.fit"), path.join(downloads, "heavy.fit")];
    await fs.writeFile(good, ride(1500));
    await fs.writeFile(heavy, tooHeavy(ride(1500)));
    const { imported, refused } = await importFitFiles([heavy, good], importDir);
    expect(refused).toEqual([{ file: "heavy.fit", reason: "too-heavy" }]);
    expect(await fs.readdir(importDir)).toEqual(imported.map((r) => `${r.hash}.fit`));
    expect(imported).toHaveLength(1);
  });

  it("skips one already in the rides folder, and still computes the profile", async () => {
    const { zwiftDir } = await folders();
    await fs.writeFile(path.join(zwiftDir, "2026-11-20-18-00-00.fit"), ride(1500));
    await fs.writeFile(path.join(zwiftDir, "2026-11-21-18-00-00.fit"), tooHeavy(ride(1500)));
    const profile = await computeProfile(zwiftDir, { windowDays: 0 });
    expect(profile).toMatchObject({ rides: 1, skipped: 1 });
  });
});
