import fs from "node:fs";
import path from "node:path";
import { parseFitDetailed } from "../../src/history/fit";
import { calibrationPoints, DEFAULT_RIDE_PARAMS } from "../../src/game/virtualSpeed";
import { buildCourse, sameRoute, trackFromSamples, type AltitudeTrack, type CourseProfile, type RideOnRoute, type RouteKey } from "../../src/race/course";
import { estimateFinish, finishRecord, rideCheckpoints, type FinishRecord } from "../../src/race/routeFinish";
import { logOfRide, parseRouteLog, progressOfRide, rideOnLog, rideStartFromFileName, routeOfRide, type RouteLog } from "../../src/race/routeLog";
import { calibrateSpeed, type SpeedCalibration } from "../../src/race/timeToFinish";
import type { Sample } from "../../src/types";
import type { CourseMessage } from "../shared/api";
import { writeFileAtomic } from "./raceJournal";

/**
 * The course profile of the route being ridden, built in the main process from files on this computer only:
 * - every saved ride in Zwift/Activities is matched to its route through the logs in Zwift/Logs (Log.txt and the
 *   game's "Log (old N).txt" copies), and its altitude kept in an index in the app's data folder, so a ride stays
 *   usable after the game has deleted its log;
 * - the route set now comes from Log.txt, the altitude ridden so far from the ride file being recorded;
 * - the game's own progress along the route (checkpoints, "Route complete") comes from the same logs: kept per ride
 *   in the index, it places the finish of the next rides on the route (src/race/routeFinish.ts).
 * Nothing leaves the computer: the coach only receives the facts computed from the profile.
 */

const INDEX_VERSION = 1;
/** A route set in Log.txt more than this long ago is not the one about to be ridden. */
const ROUTE_FRESH_MS = 2 * 3_600_000;

interface IndexedRide {
  size: number;
  mtimeMs: number;
  startMs?: number;
  /** Absent with a start: no log covered the ride, so its file was not read. */
  endMs?: number;
  route?: RouteKey;
  /** Altitude track (ride metres, 0.1 m), kept only for a ride whose route is known. */
  track?: AltitudeTrack;
  /** Checkpoints and finish in ride metres, when the log follows the ride to its "Route complete". */
  finish?: FinishRecord;
  /** The log covering the ride was read for its progress (absent in indexes written before it was). */
  progressRead?: boolean;
}

interface CourseIndex {
  version: number;
  rides: Record<string, IndexedRide>;
}

const isDatedRide = (name: string) => rideStartFromFileName(name) !== undefined;
const isLog = (name: string) => /^Log(?: \(old \d+\))?\.txt$/i.test(name);
const compact = (t: AltitudeTrack): AltitudeTrack => ({ ...t, altM: t.altM.map((a) => Math.round(a * 10) / 10) });

/** Keeps a result until one of the values it was computed from is another one. */
function kept<T>(): (from: readonly unknown[], compute: () => T) => T {
  let last: { from: readonly unknown[]; result: T } | undefined;
  return (from, compute) => {
    if (from.length !== last?.from.length || from.some((value, i) => value !== last?.from[i])) last = { from, result: compute() };
    return last.result;
  };
}

export interface CourseServiceOptions {
  activitiesDir: string;
  /** Folders the game used before that one, with rides and logs it left there. */
  earlierDirs?: readonly string[];
  /** JSON file of the index, in the app's data folder. */
  indexFile: string;
  /** The rider's weight (settings), for times on the road; without it the profile is sent without a road model. */
  weightKg: () => number | undefined;
  send: (message: CourseMessage | undefined) => void;
  nowMs?: () => number;
}

export class CourseService {
  private index: CourseIndex = { version: INDEX_VERSION, rides: {} };
  private loaded = false;
  private scanning: Promise<void> | undefined;
  private active = false;
  private rescan = false;
  private saving: Promise<void> = Promise.resolve();
  private log: RouteLog | undefined;
  private logMtimeMs = 0;
  private ride: { file: string; startMs?: number; samples: readonly Sample[] } | undefined;
  private last: string | undefined;
  // The log changes every few seconds, the samples only when the game writes the ride file: what takes the whole ride
  // or the earlier ones is computed then.
  private readonly profile = kept<CourseProfile | undefined>();
  private readonly calibration = kept<SpeedCalibration | undefined>();

  constructor(private readonly options: CourseServiceOptions) {}

  private now(): number {
    return this.options.nowMs?.() ?? Date.now();
  }

  private get activitiesDirs(): readonly string[] {
    return [this.options.activitiesDir, ...(this.options.earlierDirs ?? [])];
  }

  /** Log.txt was read (its lines that matter, from the start: see logDigest.ts). */
  onLog(content: string, mtimeMs: number): void {
    this.log = parseRouteLog(content);
    this.logMtimeMs = mtimeMs;
    this.update();
  }

  /**
   * The ride file being recorded was read. Once the game has saved it, it is an earlier ride like the others: it is
   * indexed, so the next ride on the route knows its road and its finish without restarting the app.
   */
  onRide(file: string, startMs: number | undefined, samples: readonly Sample[], recording = true): void {
    if (!recording) {
      this.ride = undefined;
      this.onNewRide();
      return;
    }
    const name = path.basename(file);
    // The ride before this one was never saved (left without saving, or cut short by a crash): its file says no more,
    // its road and its finish are known from now on.
    const unsaved = this.ride !== undefined && this.ride.file !== name;
    this.ride = { file: name, ...(startMs !== undefined && { startMs }), samples };
    if (unsaved) this.onNewRide();
    this.update();
  }

  /** A ride was saved: index it (and any other new ride). */
  onNewRide(): void {
    if (this.active) {
      this.rescan = true;
    } else {
      this.scanning = undefined;
    }
    void this.scan().then(() => this.update());
  }

  /** Reads the index, then indexes the rides it does not hold yet. Runs once until onNewRide. */
  scan(): Promise<void> {
    this.scanning ??= this.runScans();
    return this.scanning;
  }

  private async runScans(): Promise<void> {
    this.active = true;
    try {
      do {
        this.rescan = false;
        await this.doScan().catch(() => undefined);
      } while (this.rescan);
    } finally {
      this.active = false;
    }
  }

  private async doScan(): Promise<void> {
    if (!this.loaded) {
      this.loaded = true;
      try {
        const saved = JSON.parse(await fs.promises.readFile(this.options.indexFile, "utf8")) as CourseIndex;
        if (saved.version === INDEX_VERSION && saved.rides && typeof saved.rides === "object") this.index = saved;
      } catch {
        // No index yet, or unreadable: start again.
      }
    }
    const files = new Map<string, string>();
    let allRead = true;
    for (const dir of this.activitiesDirs) {
      const names = await fs.promises.readdir(dir).catch(() => undefined);
      if (!names) allRead = false;
      for (const name of names ?? []) if (!files.has(name)) files.set(name, path.join(dir, name));
    }
    const logs = await this.readLogs();
    let changed = false;
    for (const [name, file] of files) {
      if (!isDatedRide(name)) continue;
      const stat = await fs.promises.stat(file).catch(() => undefined);
      if (!stat?.isFile() || stat.size < 10_240) continue;
      if (name === this.ride?.file) continue; // Being recorded: the live samples cover it.
      const known = this.index.rides[name];
      if (known && known.size === stat.size && Math.abs(known.mtimeMs - stat.mtimeMs) < 1) {
        if (known.startMs === undefined) continue; // Unreadable.
        // Indexed with its route and progress, or without a route: read again only if a log now has what is missing.
        if (known.route && known.progressRead) continue;
        if (known.endMs === undefined ? !logOfRide(logs, known.startMs) : !routeOfRide(logs, known.startMs, known.endMs)) continue;
      }
      const startMs = rideStartFromFileName(name);
      const entry = await this.indexRide(file, stat, startMs, logs);
      this.index.rides[name] = entry;
      changed = true;
    }
    // Nothing leaves the index when a folder is missing or cannot be read: its rides may still exist.
    for (const name of allRead ? Object.keys(this.index.rides) : []) {
      if (!files.has(name)) {
        delete this.index.rides[name];
        changed = true;
      }
    }
    if (changed) await this.save();
  }

  private async indexRide(file: string, stat: fs.Stats, startMs: number | undefined, logs: readonly RouteLog[]): Promise<IndexedRide> {
    const entry: IndexedRide = { size: stat.size, mtimeMs: stat.mtimeMs };
    // No log tells its route, as for most rides (the game keeps its last few logs): not worth reading the file.
    if (startMs !== undefined && !logOfRide(logs, startMs)) return { ...entry, startMs };
    try {
      const { startMs: firstRecordMs, samples } = await parseFitDetailed(await fs.promises.readFile(file));
      const lastT = samples[samples.length - 1]?.t;
      if (startMs === undefined || lastT === undefined) return entry;
      entry.startMs = startMs;
      entry.endMs = startMs + lastT * 1000;
      const ride = rideOnLog(logs, entry.startMs, entry.endMs, firstRecordMs !== undefined ? firstRecordMs + lastT * 1000 : undefined);
      const route = ride?.route;
      const track = route && trackFromSamples(samples);
      if (route && track) {
        entry.route = { name: route.name, ...(route.worldId !== undefined && { worldId: route.worldId }), routeM: route.routeM, leadinM: route.leadinM };
        entry.track = compact(track);
        // The log times are those of the game; the file's own first record dates its samples.
        const finish = firstRecordMs !== undefined ? finishRecord(entry.route, rideCheckpoints(ride.progress, samples, firstRecordMs)) : undefined;
        if (finish) entry.finish = finish;
        entry.progressRead = true;
      }
    } catch {
      // Unreadable file: kept in the index without a route so it is not read again.
    }
    return entry;
  }

  private async readLogs(): Promise<RouteLog[]> {
    const logs: RouteLog[] = [];
    for (const dir of this.activitiesDirs.map((activities) => path.join(path.dirname(activities), "Logs"))) {
      const names = await fs.promises.readdir(dir).catch(() => [] as string[]);
      for (const name of names.filter(isLog)) {
        try {
          const log = parseRouteLog(await fs.promises.readFile(path.join(dir, name), "utf8"));
          if (log) logs.push(log);
        } catch {
          // A log being rotated by the game: skipped this time.
        }
      }
    }
    return logs;
  }

  private save(): Promise<void> {
    const text = JSON.stringify(this.index);
    const next = this.saving.then(() => writeFileAtomic(this.options.indexFile, text)).catch(() => undefined);
    this.saving = next;
    return next;
  }

  /** The route ridden now and its profile, or undefined when the route is not known. */
  current(): CourseMessage | undefined {
    const log = this.log;
    if (!log) return undefined;
    const now = this.now();
    let route: (RouteKey & { atMs: number }) | undefined;
    let rideStartMs: number | undefined;
    const ride = this.ride;
    const rideStart = ride && (rideStartFromFileName(ride.file) ?? ride.startMs);
    // The ride under way: its route, unless another one was set since (then that ride is over or left its route).
    if (ride && rideStart !== undefined) {
      route = routeOfRide([log], rideStart, now);
      if (route) rideStartMs = ride.startMs;
    }
    if (!route) {
      // Before the ride: the route last set, if the game set it recently.
      const lastEvent = log.events[log.events.length - 1];
      if (!lastEvent || now - this.logMtimeMs > ROUTE_FRESH_MS) return undefined;
      route = lastEvent;
    }
    const key: RouteKey = { name: route.name.trim(), ...(route.worldId !== undefined && { worldId: route.worldId }), routeM: route.routeM, leadinM: route.leadinM };
    const past: RideOnRoute[] = Object.entries(this.index.rides).flatMap(([name, r]) =>
      r.route && r.track && name !== ride?.file ? [{ route: r.route, track: r.track }] : [],
    );
    const samples = rideStartMs !== undefined ? ride?.samples : undefined;
    const profile = this.profile([key.name, key.worldId, key.routeM, key.leadinM, samples, ...past.flatMap((r) => [r.route, r.track])], () => {
      const own = samples && trackFromSamples(samples);
      return buildCourse({ route: key, ...(own && { track: own }) }, past);
    });
    // Where the game ends the lap: from this ride's checkpoints and earlier rides logged to their finish.
    const learned = Object.entries(this.index.rides).flatMap(([name, r]) =>
      r.route && r.finish && name !== ride?.file && sameRoute(key, r.route) ? [r.finish] : [],
    );
    const live =
      rideStartMs !== undefined && ride ? rideCheckpoints(progressOfRide(log, route, rideStartMs, now), ride.samples, rideStartMs) : undefined;
    const finish = estimateFinish(key, live, learned);
    const weightKg = this.options.weightKg();
    const params = weightKg !== undefined ? { ...DEFAULT_RIDE_PARAMS, riderKg: weightKg } : undefined;
    const calibration = this.calibration([samples, weightKg], () => samples && params && calibrateSpeed(calibrationPoints(samples), params));
    return {
      ...(rideStartMs !== undefined && { rideStartMs }),
      route: key,
      ...(profile && { profile }),
      finish,
      ...(params && calibration && { road: { params, speedRatio: calibration.ratio }, calibratedS: calibration.seconds }),
    };
  }

  /** Sends the course when it changed. The index is read the first time a route is known. */
  private update(): void {
    if (this.log && !this.scanning) {
      void this.scan().then(() => this.update());
      return;
    }
    const message = this.current();
    const text = JSON.stringify(message ?? null);
    if (text === this.last) return;
    this.last = text;
    this.options.send(message);
  }
}
