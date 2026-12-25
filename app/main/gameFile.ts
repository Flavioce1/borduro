import fs from "node:fs";
import path from "node:path";
import { isRecordingFit } from "../../src/history/fit";
import { progressFromSamples } from "../../src/race/gameProgress";
import type { Sample } from "../../src/types";
import type { GameProgressMessage } from "../shared/api";
import { GAME_FILE_WAITS_MS, retryWhileHeld } from "./heldFile";
import { RecordingFit } from "./recordingFit";

const WATCH_RETRY_MS = 5000;

type OnRide = (file: string, startMs: number | undefined, samples: Sample[], recording: boolean) => void;

export interface WatchDirDeps {
  watch?: (
    dir: string,
    listener: (eventType: string, filename: string | Buffer | null) => void,
  ) => { on(event: "error", listener: (err: Error) => void): unknown; close(): void };
  setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (timer: ReturnType<typeof setTimeout>) => void;
  retryMs?: number;
}

/** Keeps an fs.watch attached across missing folders and watcher errors by retrying on a timer. */
function watchDir(
  dir: string,
  onFile: (name: string) => void,
  deps: WatchDirDeps = {},
  onAttach?: () => void,
): () => void {
  const watch = deps.watch ?? fs.watch;
  const schedule = deps.setTimeout ?? setTimeout;
  const cancel = deps.clearTimeout ?? clearTimeout;
  const retryMs = deps.retryMs ?? WATCH_RETRY_MS;
  let watcher: { on(event: "error", listener: (err: Error) => void): unknown; close(): void } | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const scheduleRetry = () => {
    if (stopped || retryTimer !== undefined) return;
    retryTimer = schedule(() => {
      retryTimer = undefined;
      start();
    }, retryMs);
  };

  const start = () => {
    if (stopped) return;
    let current: { on(event: "error", listener: (err: Error) => void): unknown; close(): void };
    try {
      current = watch(dir, (_event, name) => {
        if (!stopped && typeof name === "string") onFile(name);
      });
    } catch {
      scheduleRetry();
      return;
    }
    watcher = current;
    current.on("error", () => {
      if (stopped || watcher !== current) return;
      watcher = undefined;
      try {
        current.close();
      } catch {
        // Already closed by the OS after the folder disappeared.
      }
      scheduleRetry();
    });
    onAttach?.();
  };

  start();

  return () => {
    stopped = true;
    if (retryTimer !== undefined) {
      cancel(retryTimer);
      retryTimer = undefined;
    }
    const current = watcher;
    watcher = undefined;
    try {
      current?.close();
    } catch {
      // Ignore close errors during teardown.
    }
  };
}

/**
 * Watches the files Zwift writes during a ride, read-only (same folder on Mac and Windows):
 * - the dated ride file (e.g. 2026-12-06-10-08-28.fit), rewritten every ~40 s, the main source;
 * - inProgressActivity.fit, rewritten only every ~10 min (crash recovery copy), the fallback.
 * Both report the latest record they hold; the consumer keeps the most recent one.
 */
export function watchGameFile(
  activitiesDir: string,
  send: (m: GameProgressMessage) => void,
  /**
   * The samples of the dated ride file, on each read (the course profile uses the road ridden so far);
   * `recording` is false once the game has saved the ride.
   */
  onRide?: OnRide,
  deps?: WatchDirDeps,
): () => void {
  const stopInProgress = watchFitFile(path.join(activitiesDir, "inProgressActivity.fit"), send);
  let recording: { file: string; stop: () => void } | undefined;
  let stopped = false;
  const consider = (name: string) => {
    if (stopped) return;
    const file = path.join(activitiesDir, name);
    if (!isRideFile(name) || file === recording?.file || !isRecording(file)) return;
    recording?.stop();
    recording = { file, stop: watchFitFile(file, send, onRide) };
  };
  // A ride already under way when the app starts (or when the folder reappears): its file was modified recently.
  const scanRecent = () => {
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
  };
  const stopWatch = watchDir(activitiesDir, consider, deps, scanRecent);
  return () => {
    stopped = true;
    stopInProgress();
    recording?.stop();
    stopWatch();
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
  onRide?: OnRide,
): () => void {
  let previousMtimeMs: number | undefined;
  let lastRecordMs = -Infinity;
  let reading = false;
  let pendingMtimeMs: number | undefined;
  let stopped = false;
  const ride = new RecordingFit();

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
      const buffer = await retryWhileHeld(() => fs.promises.readFile(file), GAME_FILE_WAITS_MS);
      const { startMs, samples } = await ride.read(buffer);
      if (stopped) return;
      const progress = startMs === undefined ? undefined : progressFromSamples(startMs, samples, lastRecordMs);
      // Only the dated file tells: nothing is known of the header of the recovery copy once the ride is over.
      const recording = !onRide || isRecordingFit(buffer);
      if (progress && !recording) progress.saved = true;
      for (const record of progress?.fileRecords ?? []) lastRecordMs = Math.max(lastRecordMs, record.atMs);
      send({ progress, fileMtimeMs: mtimeMs, writeIntervalS });
      onRide?.(file, startMs, samples, recording);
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
export function watchActivitiesDir(
  activitiesDir: string,
  onNewRide: () => void,
  deps?: WatchDirDeps,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopWatch = watchDir(
    activitiesDir,
    (filename) => {
      // The ride being recorded changes every ~40 s: only a saved ride counts as new.
      if (!isRideFile(filename) || isRecording(path.join(activitiesDir, filename))) return;
      clearTimeout(timer);
      timer = setTimeout(() => onNewRide(), 1500);
    },
    deps,
  );
  return () => {
    clearTimeout(timer);
    stopWatch();
  };
}
