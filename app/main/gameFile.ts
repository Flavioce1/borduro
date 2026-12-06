import fs from "node:fs";
import path from "node:path";
import { isRecordingFit, parseFitDetailed } from "../../src/history/fit";
import { progressFromSamples } from "../../src/race/gameProgress";
import type { Sample } from "../../src/types";
import type { GameProgressMessage } from "../shared/api";

/**
 * Watches the files Zwift writes during a ride, read-only (same folder on Mac and Windows):
 * - the dated ride file (e.g. 2026-12-06-10-08-28.fit), rewritten every ~40 s, the main source;
 * - inProgressActivity.fit, rewritten only every ~10 min (crash recovery copy), the fallback.
 * Both report the latest record they hold; the consumer keeps the most recent one.
 */
export function watchGameFile(
  activitiesDir: string,
  send: (m: GameProgressMessage) => void,
  /** The samples of the dated ride file, on each read (the course profile uses the road ridden so far). */
  onRide?: (file: string, startMs: number | undefined, samples: Sample[]) => void,
): () => void {
  const stopInProgress = watchFitFile(path.join(activitiesDir, "inProgressActivity.fit"), send);
  let recording: { file: string; stop: () => void } | undefined;
  const consider = (name: string) => {
    const file = path.join(activitiesDir, name);
    if (!isRideFile(name) || file === recording?.file || !isRecording(file)) return;
    recording?.stop();
    recording = { file, stop: watchFitFile(file, send, onRide) };
  };
  let watcher: fs.FSWatcher | undefined;
  try {
    watcher = fs.watch(activitiesDir, (_event, name) => {
      if (typeof name === "string") consider(name);
    });
    watcher.on("error", () => undefined);
  } catch {
    // Folder missing: only the in-progress copy is watched (it may appear later).
  }
  // A ride already under way when the app starts: its file was modified within the last minutes.
  void fs.promises.readdir(activitiesDir).then(async (names) => {
    const recent = await Promise.all(
      names.filter(isRideFile).map(async (name) => {
        const stat = await fs.promises.stat(path.join(activitiesDir, name)).catch(() => undefined);
        return { name, mtimeMs: stat?.mtimeMs ?? 0 };
      }),
    );
    const newest = recent.sort((a, b) => b.mtimeMs - a.mtimeMs)[0];
    if (newest && Date.now() - newest.mtimeMs < 10 * 60_000) consider(newest.name);
  }, () => undefined);
  return () => {
    stopInProgress();
    recording?.stop();
    watcher?.close();
  };
}

const isRideFile = (name: string) => name.toLowerCase().endsWith(".fit") && name.toLowerCase() !== "inprogressactivity.fit";

/** Reads the first bytes only: a ride file still being recorded has no data size yet. */
export function isRecording(file: string): boolean {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const header = Buffer.alloc(12);
      return fs.readSync(fd, header, 0, 12, 0) === 12 && isRecordingFit(header);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function watchFitFile(
  file: string,
  send: (m: GameProgressMessage) => void,
  onRide?: (file: string, startMs: number | undefined, samples: Sample[]) => void,
): () => void {
  let previousMtimeMs: number | undefined;
  let reading = false;
  let pendingMtimeMs: number | undefined;
  let stopped = false;

  const read = async (mtimeMs: number) => {
    if (stopped) return;
    if (reading) {
      pendingMtimeMs = mtimeMs;
      return;
    }
    reading = true;
    const writeIntervalS = previousMtimeMs === undefined ? undefined : (mtimeMs - previousMtimeMs) / 1000;
    previousMtimeMs = mtimeMs;
    try {
      const { startMs, samples } = await parseFitDetailed(await fs.promises.readFile(file));
      if (stopped) return;
      const progress = startMs === undefined ? undefined : progressFromSamples(startMs, samples);
      send({ progress, fileMtimeMs: mtimeMs, writeIntervalS });
      onRide?.(file, startMs, samples);
    } catch (e) {
      if (!stopped) {
        // Zwift is still writing the file: report it and retry on the next write.
        send({ progress: undefined, fileMtimeMs: mtimeMs, writeIntervalS, error: String(e) });
      }
    } finally {
      reading = false;
      const next = pendingMtimeMs;
      pendingMtimeMs = undefined;
      if (!stopped && next !== undefined && next !== previousMtimeMs) {
        void read(next);
      }
    }
  };

  // watchFile checks the file's timestamp every second: simple, and identical on Mac and Windows.
  const onChange = (curr: fs.Stats) => {
    if (!stopped && curr.mtimeMs > 0 && curr.mtimeMs !== previousMtimeMs) void read(curr.mtimeMs);
  };
  fs.watchFile(file, { interval: 1000 }, onChange);
  fs.promises.stat(file).then(onChange, () => undefined);
  return () => {
    stopped = true;
    fs.unwatchFile(file, onChange);
  };
}

/**
 * Watches Activities for newly finished .fit rides,
 * so the profile is recomputed automatically without restarting the app.
 */
export function watchActivitiesDir(activitiesDir: string, onNewRide: () => void): () => void {
  if (!fs.existsSync(activitiesDir)) return () => undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watcher: fs.FSWatcher | undefined;

  try {
    watcher = fs.watch(activitiesDir, (_eventType, filename) => {
      if (typeof filename !== "string") return;
      // The ride being recorded changes every ~40 s: only a saved ride counts as new.
      if (!isRideFile(filename) || isRecording(path.join(activitiesDir, filename))) return;
      clearTimeout(timer);
      timer = setTimeout(() => onNewRide(), 1500);
    });
    watcher.on("error", () => undefined);
  } catch {
    return () => undefined;
  }

  return () => {
    clearTimeout(timer);
    watcher?.close();
  };
}
