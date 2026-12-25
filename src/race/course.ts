import type { Sample } from "../types";

/**
 * The course profile: altitude along the route being ridden, so the coach can see the road ahead.
 *
 * Zwift writes no gradient ahead and no profile Borduro could read. It does write the rider's own rides: every
 * activity file holds the virtual altitude and the distance of each second, and Log.txt names the route of each ride
 * (name, world, length, lead-in). A road in the game is the same at every pass, so the rider's earlier passes over a
 * route, including the laps already ridden in the ride under way, give its profile.
 *
 * Two distance scales:
 * - ride metres count from the start of the activity file, lead-in included;
 * - route metres count from the end of the lead-in, the start of the first lap.
 * The same route can have different lead-ins (a free ride and an event start in different places), so a pass from
 * another ride is placed by its own lead-in, then checked, and moved if needed, by comparing its altitude with the
 * kilometres already ridden.
 *
 * Nothing is guessed: outside the known passes the altitude is undefined, never taken as flat.
 */

/** Spacing of the altitude grid, in metres. */
export const STEP_M = 20;
/** Width of the moving average that smooths the file's altitude steps, in metres. */
const SMOOTH_M = 100;
/** A hole in the file longer than this ends the track: what lies inside it is unknown. */
const MAX_GAP_M = 250;

/** Altitude every `stepM` metres from `fromM`. NaN marks a point nobody has ridden. */
export interface AltitudeTrack {
  fromM: number;
  stepM: number;
  altM: number[];
}

export const trackEndM = (t: AltitudeTrack): number => t.fromM + (t.altM.length - 1) * t.stepM;

/** Altitude at `distanceM`, linearly interpolated; undefined outside the track or next to an unknown point. */
export function trackAt(t: AltitudeTrack, distanceM: number): number | undefined {
  const n = t.altM.length;
  if (n === 0) return undefined;
  const x = (distanceM - t.fromM) / t.stepM;
  if (x < -1e-9 || x > n - 1 + 1e-9) return undefined;
  if (n === 1) return Number.isNaN(t.altM[0]) ? undefined : t.altM[0];
  const i = Math.min(Math.max(Math.floor(x), 0), n - 2);
  const f = Math.min(Math.max(x - i, 0), 1);
  const a = t.altM[i] as number;
  const b = t.altM[i + 1] as number;
  if (f < 1e-9) return Number.isNaN(a) ? undefined : a;
  if (f > 1 - 1e-9) return Number.isNaN(b) ? undefined : b;
  if (Number.isNaN(a) || Number.isNaN(b)) return undefined;
  return a + (b - a) * f;
}

/** Centered moving average over `windowM`, shorter at both ends. */
export function smoothAltitude(altM: readonly number[], stepM: number, windowM = SMOOTH_M): number[] {
  const half = Math.max(0, Math.round(windowM / stepM / 2));
  if (half === 0) return [...altM];
  const prefix = [0];
  for (const a of altM) prefix.push((prefix[prefix.length - 1] as number) + a);
  return altM.map((_, i) => {
    const lo = Math.max(0, i - half);
    const hi = Math.min(altM.length - 1, i + half);
    return ((prefix[hi + 1] as number) - (prefix[lo] as number)) / (hi - lo + 1);
  });
}

/**
 * The altitude of a ride on a regular grid of ride metres, smoothed. Samples without distance or altitude are
 * skipped, distance going backwards is ignored, and the track stops at the first hole longer than MAX_GAP_M.
 */
export function trackFromSamples(samples: readonly Sample[], stepM = STEP_M, smoothM = SMOOTH_M): AltitudeTrack | undefined {
  const points: { d: number; a: number }[] = [];
  for (const s of samples) {
    if (typeof s.distanceM !== "number" || typeof s.altitudeM !== "number") continue;
    if (!Number.isFinite(s.distanceM) || !Number.isFinite(s.altitudeM)) continue;
    const last = points[points.length - 1];
    if (last && s.distanceM <= last.d) continue;
    if (last && s.distanceM - last.d > MAX_GAP_M) break;
    points.push({ d: s.distanceM, a: s.altitudeM });
  }
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || points.length < 2) return undefined;
  // A file starts a few metres in: within the first step, the first altitude stands for the start.
  const fromM = first.d <= stepM ? 0 : Math.ceil(first.d / stepM) * stepM;
  const n = Math.floor((last.d - fromM) / stepM) + 1;
  if (n < 2) return undefined;
  const altM: number[] = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const d = fromM + i * stepM;
    while (j < points.length - 2 && (points[j + 1] as { d: number }).d < d) j++;
    const p = points[j] as { d: number; a: number };
    const q = points[j + 1] as { d: number; a: number };
    const f = q.d > p.d ? Math.min(Math.max((d - p.d) / (q.d - p.d), 0), 1) : 0;
    altM.push(p.a + (q.a - p.a) * f);
  }
  return { fromM, stepM, altM: smoothAltitude(altM, stepM, smoothM) };
}

/** A route as the game names it in Log.txt. */
export interface RouteKey {
  name: string;
  /** The game's world number, when the log gives it. */
  worldId?: number;
  /** Length of one lap, lead-in excluded, in metres. */
  routeM: number;
  /** Lead-in of this ride, in metres (it differs between a free ride and an event on the same route). */
  leadinM: number;
}

const normalizeName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** Same name, same world (when both are known) and the same lap length (within 0.5 %, at least 25 m). */
export function sameRoute(a: RouteKey, b: RouteKey): boolean {
  const name = normalizeName(a.name);
  if (name === "" || name !== normalizeName(b.name)) return false;
  if (a.worldId !== undefined && b.worldId !== undefined && a.worldId !== b.worldId) return false;
  return Math.abs(a.routeM - b.routeM) <= Math.max(25, 0.005 * a.routeM);
}

/** A ride known to have been ridden on a route, with its altitude track in ride metres. */
export interface RideOnRoute {
  route: RouteKey;
  track: AltitudeTrack;
}

export type CourseConfidence = "high" | "medium" | "low";

export interface CourseProfile {
  /** The route ridden now, with the lead-in of this ride. */
  route: RouteKey;
  /** One lap in route metres, from 0; NaN where no pass is known. */
  lap: AltitudeTrack;
  /** The lead-in of this ride in ride metres, when this ride or a ride with the same lead-in has covered it. */
  leadin?: AltitudeTrack;
  /** The lap ends where it starts, and every point of it is known: laps can be chained. */
  loop: boolean;
  /**
   * high: passes from this ride only, or passes from other rides that match the altitude already ridden;
   * medium: passes from other rides that cannot be checked yet (too early in the ride, or a flat start);
   * low: the passes disagree. A low profile is not used for decisions.
   */
  confidence: CourseConfidence;
  /** Passes over the lap and rides they come from (this ride included). */
  passes: number;
  rides: number;
  /** Root-mean-square difference between overlapping passes, in metres; undefined without overlap. */
  spreadM?: number;
  /** Route metres of this ride compared with the other rides' passes (0 when nothing could be checked). */
  checkedM: number;
}

/** Passes above this spread are told apart from the road: the profile is not trusted. */
const MAX_SPREAD_M = 6;
const HIGH_SPREAD_M = 3;
/** Checking another ride's pass against this ride: overlap, relief and agreement needed. */
const CHECK_MIN_M = 1000;
const CHECK_MIN_RELIEF_M = 2;
const CHECK_MAX_RMS_M = 2.5;
const CHECK_REJECT_RMS_M = 5;
const MAX_SHIFT_M = 400;
/** A loop ends within this height of where it starts. */
const LOOP_TOLERANCE_M = 3;
/** Lead-ins within this distance are taken as the same. */
const SAME_LEADIN_M = 20;
/**
 * A finish this close past the known road is still on it: the distance on screen is rounded to 100 m, the game can put
 * its finish a little past the route's length (up to 184 m on the rides replayed), an earlier ride can stop at the line.
 */
export const END_MARGIN_M = 200;

/** The laps of one ride in route metres: lap k starts at leadinM + shiftM + k × routeM ride metres. */
export function lapPasses(track: AltitudeTrack, leadinM: number, routeM: number, shiftM = 0, maxLaps = Infinity): AltitudeTrack[] {
  const n = Math.floor(routeM / STEP_M) + 1;
  const out: AltitudeTrack[] = [];
  for (let k = 0; k < maxLaps; k++) {
    const start = leadinM + shiftM + k * routeM;
    if (start > trackEndM(track)) break;
    const altM: number[] = [];
    let firstI: number | undefined;
    for (let i = 0; i < n; i++) {
      const a = trackAt(track, start + i * STEP_M);
      if (a === undefined) {
        if (firstI !== undefined) break;
        continue;
      }
      firstI ??= i;
      altM.push(a);
    }
    if (firstI !== undefined && altM.length >= 2) out.push({ fromM: firstI * STEP_M, stepM: STEP_M, altM });
    // A route that does not come back to its start has no second lap: past its end, the rider is on another road.
    if (altM.length === n && Math.abs((altM[n - 1] as number) - (altM[0] as number)) > LOOP_TOLERANCE_M) break;
  }
  return out;
}

/** Root-mean-square difference between a lap and the altitudes of another ride from `from` on, where both are known. */
function compare(lapM: readonly number[], otherM: readonly number[], from: number): { rmsM: number; overlapM: number; reliefM: number } | undefined {
  let sum = 0;
  let count = 0;
  let mean = 0;
  let sq = 0;
  for (let i = 0; i < lapM.length; i++) {
    const x = lapM[i] as number;
    const y = otherM[from + i] as number;
    if (Number.isNaN(x) || Number.isNaN(y)) continue;
    sum += (x - y) ** 2;
    count += 1;
    mean += x;
    sq += x * x;
  }
  if (count < 2) return undefined;
  const m = mean / count;
  return { rmsM: Math.sqrt(sum / count), overlapM: (count - 1) * STEP_M, reliefM: Math.sqrt(Math.max(0, sq / count - m * m)) };
}

/** Merges passes into one lap: the median of the passes known at each point. */
function mergePasses(passes: readonly AltitudeTrack[], routeM: number): AltitudeTrack {
  const n = Math.floor(routeM / STEP_M) + 1;
  const altM: number[] = [];
  for (let i = 0; i < n; i++) {
    const values = passes.map((p) => trackAt(p, i * STEP_M)).filter((v): v is number => v !== undefined).sort((x, y) => x - y);
    if (values.length === 0) altM.push(Number.NaN);
    else {
      const mid = Math.floor(values.length / 2);
      altM.push(values.length % 2 ? (values[mid] as number) : ((values[mid - 1] as number) + (values[mid] as number)) / 2);
    }
  }
  return { fromM: 0, stepM: STEP_M, altM };
}

/** RMS of every pass against the merged lap, where at least two passes overlap. */
function spreadOf(passes: readonly AltitudeTrack[], lap: AltitudeTrack): number | undefined {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < lap.altM.length; i++) {
    const r = i * STEP_M;
    const values = passes.map((p) => trackAt(p, r)).filter((v): v is number => v !== undefined);
    if (values.length < 2) continue;
    for (const v of values) {
      sum += (v - (lap.altM[i] as number)) ** 2;
      count += 1;
    }
  }
  return count >= 2 ? Math.sqrt(sum / count) : undefined;
}

/** Shift (ride metres) that best lays `other` on `reference`, searched within ±MAX_SHIFT_M. */
function bestShift(reference: AltitudeTrack, other: RideOnRoute): { shiftM: number; rmsM: number; overlapM: number } | undefined {
  const { leadinM, routeM } = other.route;
  const n = Math.floor(routeM / STEP_M) + 1;
  // The shifts are steps of the grid: all of them lay the same altitudes, read here once.
  const altM = Array.from({ length: n + (2 * MAX_SHIFT_M) / STEP_M }, (_, i) => trackAt(other.track, leadinM - MAX_SHIFT_M + i * STEP_M) ?? Number.NaN);
  const lapM = reference.altM.slice(0, n);
  let best: { shiftM: number; rmsM: number; overlapM: number } | undefined;
  for (let shiftM = -MAX_SHIFT_M; shiftM <= MAX_SHIFT_M; shiftM += STEP_M) {
    const c = compare(lapM, altM, (shiftM + MAX_SHIFT_M) / STEP_M);
    if (!c || c.overlapM < CHECK_MIN_M || c.reliefM < CHECK_MIN_RELIEF_M) continue;
    if (!best || c.rmsM < best.rmsM - 1e-9 || (Math.abs(c.rmsM - best.rmsM) < 1e-9 && Math.abs(shiftM) < Math.abs(best.shiftM))) {
      best = { shiftM, rmsM: c.rmsM, overlapM: c.overlapM };
    }
  }
  return best;
}

/**
 * Builds the profile of the route ridden now from the rides on the same route: the ride under way (its track so far,
 * if any) and earlier rides. Rides on another route are left out. Returns undefined when nothing is known.
 */
export function buildCourse(current: { route: RouteKey; track?: AltitudeTrack }, past: readonly RideOnRoute[]): CourseProfile | undefined {
  const { route } = current;
  if (!(route.routeM > STEP_M)) return undefined;
  const own = current.track ? lapPasses(current.track, route.leadinM, route.routeM) : [];
  const ownLap = own.length > 0 ? mergePasses(own, route.routeM) : undefined;
  const others = past.filter((r) => sameRoute(route, r.route));

  // Reference to check the other rides against: this ride's own laps, else the other ride that covers the most.
  const longest = [...others].sort((a, b) => trackEndM(b.track) - trackEndM(a.track))[0];
  const reference = ownLap ?? (longest ? mergePasses(lapPasses(longest.track, longest.route.leadinM, longest.route.routeM), route.routeM) : undefined);

  const passes: AltitudeTrack[] = [...own];
  let rides = own.length > 0 ? 1 : 0;
  let checkedM = 0;
  let unchecked = false;
  for (const ride of others) {
    let shiftM = 0;
    const isReference = !ownLap && ride === longest;
    if (!isReference && reference) {
      const best = bestShift(reference, ride);
      if (best && best.rmsM > CHECK_REJECT_RMS_M) continue; // Its altitude does not match: not the same road.
      if (best && best.rmsM <= CHECK_MAX_RMS_M) {
        shiftM = best.shiftM;
        if (ownLap) checkedM = Math.max(checkedM, best.overlapM);
      } else if (ownLap) unchecked = true;
    } else if (ownLap === undefined) {
      unchecked = true;
    }
    const ridePasses = lapPasses(ride.track, ride.route.leadinM, ride.route.routeM, shiftM);
    if (ridePasses.length === 0) continue;
    passes.push(...ridePasses);
    rides += 1;
  }
  if (passes.length === 0) return undefined;
  const lap = mergePasses(passes, route.routeM);
  const spreadM = spreadOf(passes, lap);
  const first = lap.altM[0] as number;
  const last = lap.altM[lap.altM.length - 1] as number;
  const loop = lap.altM.every((a) => !Number.isNaN(a)) && Math.abs(first - last) <= LOOP_TOLERANCE_M;
  const confidence: CourseConfidence =
    spreadM !== undefined && spreadM > MAX_SPREAD_M
      ? "low"
      : unchecked || (spreadM !== undefined && spreadM > HIGH_SPREAD_M)
        ? "medium"
        : "high";
  const leadin = leadinTrack(current, others);
  return {
    route,
    lap,
    ...(leadin && { leadin }),
    loop,
    confidence,
    passes: passes.length,
    rides,
    ...(spreadM !== undefined && { spreadM: Math.round(spreadM * 10) / 10 }),
    checkedM,
  };
}

/** The lead-in of this ride: from its own track, else from another ride with the same lead-in. */
function leadinTrack(current: { route: RouteKey; track?: AltitudeTrack }, others: readonly RideOnRoute[]): AltitudeTrack | undefined {
  const { leadinM } = current.route;
  if (leadinM < STEP_M) return undefined;
  const cut = (t: AltitudeTrack): AltitudeTrack | undefined => {
    const n = Math.floor((Math.min(leadinM, trackEndM(t)) - t.fromM) / t.stepM) + 1;
    return n >= 2 ? { fromM: t.fromM, stepM: t.stepM, altM: t.altM.slice(0, n) } : undefined;
  };
  const own = current.track && cut(current.track);
  if (own && trackEndM(own) >= leadinM - STEP_M) return own;
  const same = others.find((r) => Math.abs(r.route.leadinM - leadinM) <= SAME_LEADIN_M && trackEndM(r.track) >= leadinM);
  return (same && cut(same.track)) ?? own;
}

/** Altitude at a ride distance, or undefined where the road is not known. Laps of a loop are chained. */
export function altitudeAt(c: CourseProfile, rideM: number): number | undefined {
  const { leadinM, routeM } = c.route;
  if (rideM < leadinM) return c.leadin ? trackAt(c.leadin, rideM) : undefined;
  let r = rideM - leadinM;
  if (c.loop) r = ((r % routeM) + routeM) % routeM;
  const end = trackEndM(c.lap);
  if (r > end && r <= routeM + 1e-9) {
    // The last grid point stops short of the lap's end: on a loop the road joins the start, else it is held.
    const last = c.lap.altM[c.lap.altM.length - 1] as number;
    if (Number.isNaN(last)) return undefined;
    if (!c.loop) return r - end < STEP_M ? last : undefined;
    const first = c.lap.altM[0] as number;
    return last + (first - last) * ((r - end) / (routeM - end));
  }
  const a = trackAt(c.lap, r);
  if (a !== undefined) return a;
  // Less than a step past the last known point (a ride that stopped just short of the line): held.
  const i = Math.floor(r / STEP_M);
  const before = c.lap.altM[i];
  return before !== undefined && !Number.isNaN(before) && r >= 0 ? before : undefined;
}

/** Altitude every STEP_M from `fromM` to `toM` (both included), stopping before the first unknown point. */
export function altitudesBetween(c: CourseProfile, fromM: number, toM: number): { fromM: number; stepM: number; altM: number[] } {
  const altM: number[] = [];
  const n = Math.max(0, Math.ceil((toM - fromM) / STEP_M)) + 1;
  for (let i = 0; i < n; i++) {
    const a = altitudeAt(c, Math.min(fromM + i * STEP_M, toM));
    if (a === undefined) break;
    altM.push(a);
  }
  return { fromM, stepM: STEP_M, altM };
}

/** Share of [fromM, toM] whose altitude is known, from the start of that stretch on (0 to 1). */
export function knownShare(c: CourseProfile, fromM: number, toM: number): number {
  if (!(toM > fromM)) return 1;
  const { altM } = altitudesBetween(c, fromM, toM);
  if (altM.length < 2) return 0;
  return Math.min(1, ((altM.length - 1) * STEP_M) / (toM - fromM));
}

/** True when the profile can stand in for the road between two ride distances: trusted and fully known. */
export function covers(c: CourseProfile | undefined, fromM: number, toM: number): c is CourseProfile {
  return c !== undefined && c.confidence !== "low" && knownShare(c, fromM, toM) >= 1;
}
