import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { checkFitWeight, hasValidCrc, MAX_FIT_BYTES, parseFitRide, type FitRide } from "../../src/history/fit";
import { rideStatsFromSamples } from "../../src/history/rideStats";
import type { FitImportResult, ImportedRide, ImportRefusal } from "../shared/api";
import { renameWithRetry, writeFileAtomic } from "./raceJournal";

/**
 * Imported rides are stored as `<sha256 of the file>.fit`: exports often share one name ("activity.fit"), and the same
 * ride is often saved under two.
 */
const HASHED_NAME = /^[0-9a-f]{64}\.fit$/;
const isFitName = (name: string) => name.toLowerCase().endsWith(".fit");
const hashOf = (content: Buffer) => createHash("sha256").update(content).digest("hex");
const storedAs = (importDir: string, hash: string) => path.join(importDir, `${hash}.fit`);

/** Adds a ride to the imported ones, whole or not at all. False when it is already there. */
export async function storeRide(importDir: string, content: Buffer): Promise<boolean> {
  const target = storedAs(importDir, hashOf(content));
  // Compared with the bytes: a file damaged since is written again.
  const existing = await fs.readFile(target).catch(() => undefined);
  if (existing?.equals(content)) return false;
  await writeFileAtomic(target, content);
  return true;
}

async function importFile(src: string, importDir: string): Promise<ImportedRide | "already-imported" | ImportRefusal["reason"]> {
  if (!isFitName(src)) return "extension";
  const stat = await fs.stat(src);
  if (!stat.isFile()) return "unreadable";
  // Before reading it: the file chosen can be of any size.
  if (stat.size > MAX_FIT_BYTES) return "too-heavy";
  const content = await fs.readFile(src);
  try {
    checkFitWeight(content);
  } catch {
    return "too-heavy";
  }
  let ride: FitRide | undefined;
  try {
    ride = await parseFitRide(content);
  } catch {
    return "unreadable";
  }
  if (!ride) return "no-records";
  const summary = rideStatsFromSamples(ride.samples, ride.recordsStartMs);
  if (!(await storeRide(importDir, content))) return "already-imported";
  return {
    hash: hashOf(content),
    startMs: ride.startMs,
    elapsedS: ride.elapsedS,
    ...(ride.timerS !== undefined && { timerS: ride.timerS }),
    hasPower: ride.samples.length > 0,
    warnings: hasValidCrc(content) ? [] : ["crc"],
    summary,
  };
}

/** Checks external .fit files (Garmin Connect, Strava export...), then copies the good ones into the import folder. */
export async function importFitFiles(filePaths: readonly string[], importDir: string): Promise<FitImportResult> {
  const result: FitImportResult = { imported: [], alreadyImported: [], refused: [] };
  for (const src of filePaths) {
    const answer = await importFile(src, importDir).catch((error: unknown) => {
      // The file cannot be opened, or its copy cannot be written: the others still get their chance.
      console.error("Ride not imported:", error);
      return "unreadable" as const;
    });
    if (answer === "already-imported") result.alreadyImported.push(path.basename(src));
    else if (typeof answer === "string") result.refused.push({ file: path.basename(src), reason: answer });
    else result.imported.push(answer);
  }
  return result;
}

/**
 * Gives the rides imported under their original name the name of their hash. Only at launch, before they are read.
 * Each one moves in a single rename, over its twin if there is one: stopped halfway, the next launch does the rest.
 */
export async function renameImportedFits(importDir: string): Promise<void> {
  const entries = await fs.readdir(importDir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") console.error("Imported rides not renamed:", error);
    return [];
  });
  for (const entry of entries) {
    if (!entry.isFile() || !isFitName(entry.name) || HASHED_NAME.test(entry.name)) continue;
    try {
      const file = path.join(importDir, entry.name);
      const target = storedAs(importDir, hashOf(await fs.readFile(file)));
      const existing = await fs.lstat(target).catch(() => undefined);
      if (existing && !existing.isFile()) throw new Error(`Not a regular file: ${target}`);
      await renameWithRetry(file, target);
    } catch (error) {
      console.error("Imported ride not renamed:", error);
    }
  }
}
