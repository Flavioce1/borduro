import fs from "node:fs";
import path from "node:path";
import { fitCriticalPower, type CriticalPowerModel } from "../../src/engine/criticalPower";
import { mergeCurves, powerCurve, toPerSecondPower, type PowerCurvePoint } from "../../src/engine/powerCurve";
import { checkFitWeight, isRecordingFit, parseFit, parseFitDetailed } from "../../src/history/fit";
import { rideStatsFromSamples, type RideStats } from "../../src/history/rideStats";
import { profileFromCurve } from "../../src/profile";
import { stravaRideStats, withoutLocalDuplicates, type StravaRide } from "../../src/strava/activities";
import type { AthleteProfile, Sample } from "../../src/types";
import { t, tn } from "../shared/i18n";
import type { TypedBests } from "../shared/settings";
import { isRecording } from "./gameFile";

export interface RideInfo {
  file: string;
  sizeKb: number;
  sizeBytes: number;
  mtimeMs: number;
}

/**
 * A ride being recorded is written every ~40 s. Older files are not opened to tell: OneDrive would download each one kept
 * online only, and the app would wait for it.
 */
const RECORDING_FRESH_MS = 24 * 3_600_000;

/** What a folder holds; undefined when it is missing or cannot be read (macOS asks the rider to allow Documents). */
function filesOf(dir: string): string[] | undefined {
  try {
    return fs.readdirSync(dir);
  } catch {
    return undefined;
  }
}

export const isRefused = (dir: string) => fs.existsSync(dir) && !filesOf(dir);

/** Finished rides: skips the ride being recorded, the in-progress copy and the empty files of the game (under 10 KB). */
export function listRides(dir: string, minKb = 10): RideInfo[] {
  return (filesOf(dir) ?? [])
    .filter((f) => f.toLowerCase().endsWith(".fit") && f !== "inProgressActivity.fit")
    .flatMap((file) => {
      try {
        const stat = fs.statSync(path.join(dir, file));
        if (!stat.isFile()) return [];
        const sizeKb = Math.round(stat.size / 1024);
        if (sizeKb < minKb) return [];
        if (Date.now() - stat.mtimeMs < RECORDING_FRESH_MS && isRecording(path.join(dir, file))) return [];
        return [{ file, sizeKb, sizeBytes: stat.size, mtimeMs: stat.mtimeMs }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.file.localeCompare(a.file));
}

/** The files chosen by the rider count whatever their size: 5 minutes flat out can hold in less than 10 KB. */
export const listImportedRides = (dir: string) => listRides(dir, 0);

/** The rides of the game's folders, the one used now first: a ride copied from one to another counts once. */
export function listGameRides(dirs: readonly string[]): { dir: string; ride: RideInfo }[] {
  const seen = new Set<string>();
  return dirs.flatMap((dir) =>
    listRides(dir).flatMap((ride) => {
      const name = ride.file.toLowerCase();
      if (seen.has(name)) return [];
      seen.add(name);
      return [{ dir, ride }];
    }),
  );
}

export interface ProfileResult {
  curve: PowerCurvePoint[];
  model: CriticalPowerModel;
  /** Which of the two powers behind the model were typed by the rider, above anything ridden: never in `curve`. */
  typed?: Partial<AthleteProfile> & { typedAtMs: number };
  safety: number;
  rides: number;
  /** Number of imported rides (Garmin / Strava .fit) taken from the extra folders. */
  importedRides: number;
  /** Number of rides read from Strava (rides already in the local FIT files are not counted twice). */
  stravaRides: number;
  /** Number of unreadable FIT files skipped. */
  skipped: number;
  /** Requested window in days (0 = full history). */
  windowDays: number;
  /** True if the computation had to fall back to the full history for lack of recent data. */
  usedAllHistory: boolean;
  /** Aggregates of every ride known (whole history, a Zwift ride also on Strava counted once), for the coach. */
  rideStats: RideStats[];
}

export interface ComputeProfileOptions {
  safety?: number;
  /** 0 = full history; otherwise rides from the last N days. */
  windowDays?: number;
  /** Folders the game used before `dir`, whose rides it left there. */
  earlierDirs?: readonly string[];
  /** Extra folders (e.g. .fit files imported from Garmin / Strava). */
  extraDirs?: string[];
  /** JSON cache of per-ride curves (avoids re-reading every FIT file on each launch). */
  cacheFile?: string;
  /** Rides read from Strava: their power curve completes the profile, their summary the training history. */
  stravaRides?: readonly StravaRide[];
  /** Best powers typed by the rider: they count like a ride of the day they were typed, or alone without any ride. */
  typedBests?: TypedBests;
  nowMs?: number;
}

interface CacheEntry {
  sizeBytes: number;
  mtimeMs: number;
  curve: PowerCurvePoint[];
  /** Ride aggregates; absent from caches written before the coach used the history (the file is read again). */
  stats?: RideStats;
  /** STATS_VERSION the aggregates were computed with. */
  statsV?: number;
}

/** To raise when the aggregates are computed differently: the files are then read once more. 2: pauses left out of NP. */
const STATS_VERSION = 2;

type CurveCache = Record<string, CacheEntry>;

function readCache(cacheFile?: string): CurveCache {
  if (!cacheFile) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(cacheFile, "utf8")) as unknown;
    return typeof raw === "object" && raw !== null ? (raw as CurveCache) : {};
  } catch {
    return {};
  }
}

async function writeCache(cacheFile: string | undefined, cache: CurveCache): Promise<void> {
  if (!cacheFile) return;
  try {
    await fs.promises.mkdir(path.dirname(cacheFile), { recursive: true });
    await fs.promises.writeFile(cacheFile, JSON.stringify(cache));
  } catch {
    // The cache is an optimization: a failure must never block the profile.
  }
}

/** Ride date: taken from the Zwift file name (YYYY-MM-DD-HH-MM-SS) if present, otherwise the file date. */
function rideTimestampMs(ride: RideInfo): number {
  const m = ride.file.match(/^(\d{4})-(\d{2})-(\d{2})(?:-(\d{2})-(\d{2})(?:-(\d{2}))?)?/);
  if (m) {
    const ts = Date.UTC(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4] ?? 0),
      Number(m[5] ?? 0),
      Number(m[6] ?? 0),
    );
    if (Number.isFinite(ts)) return ts;
  }
  return ride.mtimeMs;
}

/** Two recordings of the same ride start within this of each other. */
const SAME_RIDE_MS = 10 * 60_000;

/**
 * When a ride started. The game's own files are dated by their name, in the rider's local time. An imported file has
 * any name ("7654321_ACTIVITY.fit") and the date of its copy, so only the time recorded inside says when it was
 * ridden: dated by its copy, an old ride would count as today's form.
 */
function rideStartMs(ride: RideInfo, imported: boolean, recordedMs: number | undefined): number {
  return imported && recordedMs !== undefined ? recordedMs : rideTimestampMs(ride);
}

/** Computes the profile (best efforts and critical power) from local rides, with caching and error tolerance. */
export async function computeProfile(
  dir: string,
  safetyOrOptions: number | ComputeProfileOptions = 0.95,
): Promise<ProfileResult> {
  const opts: ComputeProfileOptions =
    typeof safetyOrOptions === "number" ? { safety: safetyOrOptions } : safetyOrOptions;
  const safety = opts.safety ?? 0.95;
  const windowDays = opts.windowDays ?? 0;
  const nowMs = opts.nowMs ?? Date.now();

  const primaryRides = listGameRides([dir, ...(opts.earlierDirs ?? [])]).map((entry) => ({ ...entry, imported: false }));
  const extraRides = (opts.extraDirs ?? []).flatMap((extraDir) =>
    listImportedRides(extraDir).map((ride) => ({ dir: extraDir, ride, imported: true })),
  );
  const allEntries = [...primaryRides, ...extraRides];
  if (allEntries.length === 0 && !opts.stravaRides?.some((r) => r.curve.length > 0) && !opts.typedBests) {
    throw new Error(isRefused(dir) ? t("Borduro is not allowed to read {dir}.", { dir }) : t("No rides found in {dir}.", { dir }));
  }

  const cache = readCache(opts.cacheFile);
  let cacheDirty = false;
  const nextCache: CurveCache = {};

  type Source = "local" | "imported" | "strava";
  const parsed: { startMs: number; source: Source; curve: PowerCurvePoint[] }[] = [];
  const rideStats: RideStats[] = [];
  // A ride of the game exported and imported again is the same training: its load must not count twice.
  const localStarts: number[] = [];
  const addStats = (stats: RideStats, imported: boolean) => {
    if (!imported) localStarts.push(stats.startMs);
    else if (localStarts.some((start) => Math.abs(start - stats.startMs) <= SAME_RIDE_MS)) return;
    rideStats.push(stats);
  };
  let skipped = 0;

  for (const entry of allEntries) {
    const { dir: sourceDir, ride, imported } = entry;
    const key = `${sourceDir}:${ride.file}`;
    const source: Source = imported ? "imported" : "local";
    const hit = cache[key];
    const cached = hit && hit.sizeBytes === ride.sizeBytes && hit.mtimeMs === ride.mtimeMs && Array.isArray(hit.curve) ? hit : undefined;
    if (cached?.stats && cached.statsV === STATS_VERSION) {
      nextCache[key] = cached;
      parsed.push({ startMs: rideStartMs(ride, imported, cached.stats.startMs), source, curve: cached.curve });
      addStats(cached.stats, imported);
      continue;
    }
    try {
      const content = await fs.promises.readFile(path.join(sourceDir, ride.file));
      // Never finished: the game stopped during the ride.
      if (isRecordingFit(content)) continue;
      const { startMs, samples } = await parseFitDetailed(content);
      const stats = rideStatsFromSamples(samples, startMs ?? rideTimestampMs(ride));
      // A cached curve whose file no longer yields samples is kept: the profile does not lose a ride it had.
      const curve = stats?.curve ?? (cached?.curve.length ? cached.curve : powerCurve(toPerSecondPower(samples)));
      nextCache[key] = { sizeBytes: ride.sizeBytes, mtimeMs: ride.mtimeMs, curve, ...(stats && { stats, statsV: STATS_VERSION }) };
      cacheDirty = true;
      parsed.push({ startMs: rideStartMs(ride, imported, startMs), source, curve });
      if (stats) addStats(stats, imported);
    } catch {
      if (cached) {
        nextCache[key] = cached;
        parsed.push({ startMs: rideStartMs(ride, imported, cached.stats?.startMs), source, curve: cached.curve });
        // Computed the former way, but the file can no longer be read: better than losing the ride.
        if (cached.stats) addStats(cached.stats, imported);
      } else {
        skipped += 1;
      }
    }
  }

  if (cacheDirty || Object.keys(nextCache).length !== Object.keys(cache).length) {
    await writeCache(opts.cacheFile, nextCache);
  }

  // Strava rides that are not already among the FIT files (a Zwift ride is also on Strava).
  const startsOf = (source: Source) => parsed.filter((item) => item.source === source).map((item) => item.startMs);
  // The game's files are dated in local time, imported ones in universal time (see rideStartMs).
  const importedStarts = startsOf("imported");
  const notImported = (ride: StravaRide) => !importedStarts.some((start) => Math.abs(start - ride.startMs) <= SAME_RIDE_MS);
  for (const ride of withoutLocalDuplicates(opts.stravaRides ?? [], startsOf("local"), SAME_RIDE_MS).filter(notImported)) {
    if (ride.curve.length > 0) parsed.push({ startMs: ride.startLocalMs, source: "strava", curve: ride.curve });
    rideStats.push(stravaRideStats(ride));
  }

  if (parsed.length === 0 && !opts.typedBests) {
    // The game's rides come first: another folder holds the files only when the game has none.
    const from = allEntries[0]?.dir ?? dir;
    throw new Error(
      tn(skipped, "No usable rides in {dir} ({n} unreadable file).", "No usable rides in {dir} ({n} unreadable files).", { dir: from }),
    );
  }

  const buildFrom = (subset: typeof parsed, bests?: TypedBests) => {
    const curve = mergeCurves(subset.map((item) => item.curve));
    let model: CriticalPowerModel;
    try {
      model = fitCriticalPower(profileFromCurve(curve, { safety, extra: bests }));
    } catch {
      throw new Error(t("No profile yet: it needs a ride with power, at least 20 minutes long, 5 of them harder."));
    }
    const importedRides = subset.filter((item) => item.source === "imported").length;
    const stravaRides = subset.filter((item) => item.source === "strava").length;
    const ridden = (windowS: number) => curve.find((point) => point.windowS === windowS)?.watts ?? 0;
    const typed = {
      ...(bests && bests.best5min > ridden(300) && { best5min: bests.best5min }),
      ...(bests && bests.best20min > ridden(1200) && { best20min: bests.best20min }),
    };
    return {
      curve, model, rides: subset.length, importedRides, stravaRides,
      ...(bests && (typed.best5min || typed.best20min) && { typed: { ...typed, typedAtMs: bests.typedAtMs } }),
    };
  };

  if (windowDays > 0) {
    const cutoff = nowMs - windowDays * 86_400_000;
    const recent = parsed.filter((item) => item.startMs >= cutoff);
    const recentBests = opts.typedBests && opts.typedBests.typedAtMs >= cutoff ? opts.typedBests : undefined;
    if (recent.length > 0 || recentBests) {
      try {
        const result = buildFrom(recent, recentBests);
        return { ...result, safety, skipped, windowDays, usedAllHistory: false, rideStats };
      } catch {
        // Not enough recent efforts (e.g. no ride over 20 min): fall back to the full history.
      }
    }
    const fallback = buildFrom(parsed, opts.typedBests);
    return { ...fallback, safety, skipped, windowDays, usedAllHistory: true, rideStats };
  }

  const result = buildFrom(parsed, opts.typedBests);
  return { ...result, safety, skipped, windowDays: 0, usedAllHistory: false, rideStats };
}

/**
 * Where to copy an imported file. Exports often share one name ("activity.fit"): a different ride gets a number
 * instead of replacing the first one; the same file imported again keeps its place.
 */
export async function importDestination(src: string, importDir: string, content: Buffer): Promise<string> {
  const { name, ext } = path.parse(src);
  for (let n = 1; ; n++) {
    const dest = path.join(importDir, n === 1 ? `${name}${ext}` : `${name} (${n})${ext}`);
    const existing = await fs.promises.readFile(dest).catch(() => undefined);
    if (!existing || existing.equals(content)) return dest;
  }
}

/** Copies external .fit files (Garmin Connect, Strava export...) into the local import folder. */
export async function importFitFiles(filePaths: readonly string[], importDir: string): Promise<number> {
  await fs.promises.mkdir(importDir, { recursive: true });
  let count = 0;
  for (const src of filePaths) {
    if (!src.toLowerCase().endsWith(".fit")) continue;
    try {
      const content = await fs.promises.readFile(src);
      checkFitWeight(content);
      await fs.promises.copyFile(src, await importDestination(src, importDir, content));
      count += 1;
    } catch {
      // Skip inaccessible files, and those too heavy to be a ride.
    }
  }
  return count;
}

/** Loads a recorded ride (the hidden demo of the automated UI test). */
export async function loadRide(dir: string, file: string): Promise<Sample[]> {
  // path.basename prevents escaping the Activities folder with a crafted file name.
  return parseFit(await fs.promises.readFile(path.join(dir, path.basename(file))));
}
