import { ZwiftAdapter } from "../../src/game/zwift";
import type { PositionPoint } from "../../src/race/zwiftOdometer";
import type { CourseMessage, GameProgressMessage, ZwiftRouteInfo } from "../shared/api";
import { CourseService } from "./course";
import type { ZwiftFolders } from "./platform";
import { watchActivitiesDir, watchGameFile } from "./gameFile";
import { gameJustOpened, rideClosed, watchZwiftLog } from "./zwiftLog";

export interface ZwiftWatchEvents {
  /** Live distance and speed: on each file write, then every second from the live estimate. */
  onProgress(message: GameProgressMessage): void;
  /** Route detected in Log.txt (undefined when the log cannot be read). */
  onRoute(route: ZwiftRouteInfo | undefined): void;
  /** A finished ride was saved: the power profile needs refreshing. */
  onNewRide(): void;
  /** Profile of the route ridden, from the rider's earlier rides on it. */
  onCourse?(course: CourseMessage | undefined): void;
}

export interface ZwiftWatchOptions {
  /** Folders the game used before this one: their rides also tell the profile of a route. */
  earlierDirs?: readonly string[];
  /** Index of the rides on each route, in the app's data folder. Without it no course profile is built. */
  courseIndexFile?: string;
  weightKg?: () => number | undefined;
  /** Whether Zwift runs, undefined when that is not known. */
  running?: () => boolean | undefined;
}

/**
 * Watches everything Zwift writes in its folder, read-only, and feeds the Zwift adapter.
 * The FIT file gives the exact distance every ~40 s; the log gives the position every ~8 s.
 * In between, the live estimate is sent every second so the race screen never waits for a write.
 */
export function watchZwift(activitiesDir: string, events: ZwiftWatchEvents, options: ZwiftWatchOptions = {}): () => void {
  const zwift = new ZwiftAdapter<GameProgressMessage>();
  let positions: readonly PositionPoint[] = [];
  const course = options.courseIndexFile
    ? new CourseService({
        activitiesDir,
        earlierDirs: options.earlierDirs ?? [],
        indexFile: options.courseIndexFile,
        weightKg: options.weightKg ?? (() => undefined),
        send: (m) => {
          zwift.setCourse(m?.profile);
          events.onCourse?.(m);
        },
      })
    : undefined;
  const stopFile = watchGameFile(
    activitiesDir,
    (m) => {
      const update = zwift.onFile(m, Date.now());
      if (update) events.onProgress(update);
    },
    (file, startMs, samples, recording) => course?.onRide(file, startMs, samples, recording),
  );
  const timer = setInterval(() => {
    let m = zwift.tick(Date.now());
    // Silent and no longer running: its distance must not go on by itself, as it does while its log is only late.
    if (m?.progress?.estimated && options.running?.() === false) {
      // Just launched, Borduro may have read the log before the ride file, and it will not change any more.
      zwift.onPositions(positions);
      m = zwift.onGameClosed();
    }
    if (m) events.onProgress(m);
  }, 1000);
  const stopActivities = watchActivitiesDir(activitiesDir, () => {
    course?.onNewRide();
    events.onNewRide();
  });
  const stopLog = watchZwiftLog(
    activitiesDir,
    events.onRoute,
    (logged) => zwift.onPositions((positions = logged)),
    (content, mtimeMs) => {
      const last = zwift.onRideClosed(rideClosed(content), Date.now(), gameJustOpened(content));
      if (last) events.onProgress(last);
      course?.onLog(content, mtimeMs);
    },
  );
  return () => {
    clearInterval(timer);
    stopFile();
    stopActivities();
    stopLog();
  };
}

/**
 * Watches the folder the game writes in, and moves to another one when the game does: installed or updated while
 * Borduro is open, Zwift on Windows may start writing elsewhere.
 */
export function followZwift(folders: () => ZwiftFolders, watch: (folders: ZwiftFolders) => () => void, everyMs = 10_000): () => void {
  let current = folders();
  let stop = watch(current);
  const timer = setInterval(() => {
    const next = folders();
    if (next.live === current.live) return;
    stop();
    current = next;
    stop = watch(next);
  }, everyMs);
  return () => {
    clearInterval(timer);
    stop();
  };
}
