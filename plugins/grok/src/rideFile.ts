import { constants } from "node:fs";
import fs from "node:fs/promises";
import { checkFitWeight, hasValidCrc, isRecordingFit, MAX_FIT_BYTES, parseFitRide, type FitRide } from "../../../src/history/fit";
import { rideStatsFromSamples, type RideStats } from "../../../src/history/rideStats";

/** The reasons of the app's import (ImportRefusal), then those of the plugin, which can be given any path. */
const REFUSALS = {
  extension: "The file name does not end in .fit.",
  "too-heavy": `The file is too heavy to be a ride (${MAX_FIT_BYTES / 1024 / 1024} MiB at most).`,
  unreadable: "The file cannot be read, or is not a valid .fit file.",
  "no-records": "The file holds no record with a time.",
  "not-found": "There is no file at this path.",
  "symbolic-link": "The path is a symbolic link: give the path of the file itself.",
  "not-a-file": "The path is not a regular file.",
  "network-path": "The path is on another computer: copy the file to this one first.",
  "still-recording": "The ride was never finished: critical power leaves it out, like the app.",
} as const;
export type RefusalReason = keyof typeof REFUSALS;

export interface FileError {
  path: string;
  reason: RefusalReason;
  message: string;
}

export const fileError = (path: string, reason: RefusalReason): FileError => ({ path, reason, message: REFUSALS[reason] });
export const isFileError = (value: object): value is FileError => "reason" in value;

export interface Ride {
  path: string;
  ride: FitRide;
  /** The app's figures; undefined for a ride without power. */
  stats: RideStats | undefined;
  /** "crc": the checksum is wrong, the file may be damaged. */
  warnings: ("crc" | "still-recording")[];
}

/** The content of a regular file, never more than MAX_FIT_BYTES of it. */
async function readBounded(path: string): Promise<Buffer | RefusalReason> {
  // On Windows, only looking at such a path connects to the computer it names.
  if (process.platform === "win32" && /^[\\/]{2}/.test(path)) return "network-path";
  const found = await fs.lstat(path);
  if (found.isSymbolicLink()) return "symbolic-link";
  if (!found.isFile()) return "not-a-file";
  if (found.size > MAX_FIT_BYTES) return "too-heavy";

  // The path can lead elsewhere by now: no link is followed, no pipe is waited for (Windows has neither flag), and what
  // was opened is checked again.
  const file = await fs.open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = await file.stat();
    if (!opened.isFile()) return "not-a-file";
    if (opened.size > MAX_FIT_BYTES) return "too-heavy";
    // A file that grows meanwhile is read up to the size it had.
    const content = Buffer.alloc(opened.size);
    let length = 0;
    while (length < content.length) {
      const { bytesRead } = await file.read(content, length, content.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    return content.subarray(0, length);
  } finally {
    await file.close();
  }
}

/** Reads one ride with the app's own code, or says why not. Never throws: the other files still get their chance. */
export async function readRide(path: string): Promise<Ride | FileError> {
  if (!path.toLowerCase().endsWith(".fit")) return fileError(path, "extension");
  let content: Buffer | RefusalReason;
  try {
    content = await readBounded(path);
  } catch (error) {
    return fileError(path, (error as NodeJS.ErrnoException).code === "ENOENT" ? "not-found" : "unreadable");
  }
  if (typeof content === "string") return fileError(path, content);
  try {
    checkFitWeight(content);
  } catch {
    return fileError(path, "too-heavy");
  }
  try {
    const ride = await parseFitRide(content);
    if (!ride) return fileError(path, "no-records");
    return {
      path,
      ride,
      stats: rideStatsFromSamples(ride.samples, ride.recordsStartMs),
      warnings: isRecordingFit(content) ? ["still-recording"] : hasValidCrc(content) ? [] : ["crc"],
    };
  } catch {
    return fileError(path, "unreadable");
  }
}
