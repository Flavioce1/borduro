import { altitudeAt, altitudesBetween, END_MARGIN_M, STEP_M, type CourseProfile } from "./course";
import { nominalFinishM } from "./routeFinish";
import { courseSeconds, type RoadModel } from "./timeToFinish";

/**
 * Climbs and descents on the road ahead, from the course profile. Pure: the coach's "what's ahead?" uses it, and an
 * alert rule can call `featuresAhead` on its own to warn before a climb.
 *
 * Detection: the altitude is read every 20 m; turning points are kept only when the road has gone up or down by
 * TURN_M since the last one (small bumps are ignored), each rise between two turning points is a climb candidate,
 * two rises separated by a short, shallow dip are one climb, two rises separated by a longer flat are two, and the flat
 * ends are trimmed. A climb needs a gain of MIN_GAIN_M, an average grade of MIN_GRADE_PCT and a length of MIN_LENGTH_M;
 * descents mirror it.
 */

export const MIN_GAIN_M = 15;
export const MIN_GRADE_PCT = 2;
export const MIN_LENGTH_M = 300;
/** Hysteresis of the turning points. */
const TURN_M = 3;
/** A dip this small between two rises does not split a climb. */
const MERGE_DIP_M = 6;
const MERGE_DIP_LENGTH_M = 500;
/** Ends flatter than this (over 100 m) are trimmed off a climb or descent; a flat longer than a dip can be splits it. */
const FLAT_END_PCT = 1;
/** How far back to look for a climb the rider is already on. */
const LOOK_BACK_M = 3000;

export interface CourseFeature {
  kind: "climb" | "descent";
  /** Start and end, in ride metres. When the rider is already on it, `startM` is the rider's position. */
  startM: number;
  endM: number;
  lengthM: number;
  /** Height gained (climb, positive) or lost (descent, negative) from startM to endM. */
  gainM: number;
  /** Average grade from startM to endM, percent (negative downhill). */
  gradePct: number;
  /** The rider is already on it. */
  underway: boolean;
}

/** A feature as seen from the rider: how far, how long, how steep, and roughly how long it takes. */
export interface FeatureAhead extends CourseFeature {
  /** Distance from the rider to its start, metres (0 when underway). */
  inM: number;
  /** The known road stops on it, before the finish or the end of the route: it goes on, nobody knows how far. */
  cut?: true;
  /** Seconds to ride it at the power given, when a road model is given and its end is known. */
  estS?: number;
}

interface Series {
  fromM: number;
  stepM: number;
  altM: readonly number[];
}

/** Climbs and descents along a regular altitude series, in order. */
export function detectFeatures(series: Series): CourseFeature[] {
  const { altM, stepM, fromM } = series;
  if (altM.length < 3) return [];
  // Turning points with hysteresis: alternating lows and highs, each at least TURN_M from the previous one.
  const alt = (i: number) => altM[i] as number;
  const turns: number[] = [0];
  let trend = 0;
  let ext = 0;
  let hi = 0;
  let lo = 0;
  for (let i = 1; i < altM.length; i++) {
    const a = alt(i);
    if (trend === 0) {
      if (a > alt(hi)) hi = i;
      if (a < alt(lo)) lo = i;
      if (alt(hi) - alt(lo) < TURN_M) continue;
      const rising = lo < hi;
      const turn = rising ? lo : hi;
      if (turn > 0) turns.push(turn);
      trend = rising ? 1 : -1;
      ext = rising ? hi : lo;
    } else if (trend > 0) {
      if (a > alt(ext)) ext = i;
      else if (alt(ext) - a >= TURN_M) {
        turns.push(ext);
        trend = -1;
        ext = i;
      }
    } else if (a < alt(ext)) ext = i;
    else if (a - alt(ext) >= TURN_M) {
      turns.push(ext);
      trend = 1;
      ext = i;
    }
  }
  if (trend !== 0 && turns[turns.length - 1] !== ext) turns.push(ext);
  if (turns[turns.length - 1] !== altM.length - 1) turns.push(altM.length - 1);

  // Swings between turning points, then short shallow interruptions merged away.
  type Swing = { from: number; to: number };
  let swings: Swing[] = [];
  for (let k = 1; k < turns.length; k++) {
    const from = turns[k - 1] as number;
    const to = turns[k] as number;
    if (to > from) swings.push({ from, to });
  }
  let merged = true;
  while (merged) {
    merged = false;
    for (let k = 0; k + 2 < swings.length; k++) {
      const a = swings[k] as Swing;
      const dip = swings[k + 1] as Swing;
      const b = swings[k + 2] as Swing;
      const rise = (s: Swing) => alt(s.to) - alt(s.from);
      const sameWay = Math.sign(rise(a)) === Math.sign(rise(b)) && Math.sign(rise(dip)) === -Math.sign(rise(a));
      const dipSize = Math.abs(rise(dip));
      if (sameWay && dipSize <= Math.max(MERGE_DIP_M, 0.2 * Math.min(Math.abs(rise(a)), Math.abs(rise(b)))) && (dip.to - dip.from) * stepM <= MERGE_DIP_LENGTH_M) {
        swings = [...swings.slice(0, k), { from: a.from, to: b.to }, ...swings.slice(k + 3)];
        merged = true;
        break;
      }
    }
  }

  const span = Math.max(1, Math.round(100 / stepM));
  const steepOn = (s: Swing) => {
    const up = alt(s.to) > alt(s.from);
    return (i: number, j: number) => ((up ? 1 : -1) * (alt(j) - alt(i))) / ((j - i) * stepM) * 100 >= FLAT_END_PCT;
  };
  // A false flat, kilometres of plain, then a mountain: without a dip in between it is one swing, but not one climb.
  // The flat is measured without its last 100 m, partly on the slope: a dip merged above is not split again.
  const parts = swings.flatMap((s) => {
    const steep = steepOn(s);
    const cut: Swing[] = [];
    let from = s.from;
    let flatFrom: number | undefined;
    for (let i = s.from; i + span <= s.to; i++) {
      if (!steep(i, i + span)) {
        flatFrom ??= i;
        continue;
      }
      if (flatFrom !== undefined && (i - flatFrom - span) * stepM > MERGE_DIP_LENGTH_M) {
        cut.push({ from, to: flatFrom });
        from = i;
      }
      flatFrom = undefined;
    }
    return [...cut, { from, to: s.to }];
  });

  const out: CourseFeature[] = [];
  for (const s of parts) {
    const up = alt(s.to) > alt(s.from);
    const steep = steepOn(s);
    let from = s.from;
    let to = s.to;
    // Over 100 m first (a bump in a flat stretch is not the start), then step by step to the first steep step.
    while (to - from > span && !steep(from, from + span)) from += 1;
    while (to - from > span && !steep(to - span, to)) to -= 1;
    while (to - from > span && !steep(from, from + 1)) from += 1;
    while (to - from > span && !steep(to - 1, to)) to -= 1;
    const lengthM = (to - from) * stepM;
    const gainM = alt(to) - alt(from);
    const gradePct = lengthM > 0 ? (gainM / lengthM) * 100 : 0;
    if (lengthM < MIN_LENGTH_M || Math.abs(gainM) < MIN_GAIN_M || Math.abs(gradePct) < MIN_GRADE_PCT) continue;
    out.push({
      kind: up ? "climb" : "descent",
      startM: fromM + from * stepM,
      endM: fromM + to * stepM,
      lengthM,
      gainM,
      gradePct,
      underway: false,
    });
  }
  return out;
}

/**
 * Climbs and descents between the rider (`fromM`, ride metres) and `withinM` further on, or `untilM` (the finish)
 * if it comes first. A climb the rider is already on is listed first, from the rider's position. With a power and a
 * road model, each one gets the time it takes at that power. `knownToM` says how far the profile is known: the road
 * beyond it is unknown, never assumed flat.
 */
export function featuresAhead(
  course: CourseProfile,
  fromM: number,
  withinM: number,
  options: { untilM?: number; powerW?: number; road?: RoadModel } = {},
): { features: FeatureAhead[]; knownToM: number } {
  const toM = Math.min(fromM + withinM, options.untilM ?? Number.POSITIVE_INFINITY);
  // Look back for a climb already under way, from where the road is known (a lead-in may never have been ridden).
  let seriesFrom = Math.max(0, fromM - LOOK_BACK_M);
  while (seriesFrom < toM && altitudeAt(course, seriesFrom) === undefined) seriesFrom += STEP_M;
  // The road under the rider is unknown (a lead-in nobody rode): nothing ahead is said, even if later laps are known.
  if (seriesFrom > fromM) {
    if (altitudeAt(course, fromM) === undefined) return { features: [], knownToM: fromM };
    seriesFrom = fromM;
  }
  const series = altitudesBetween(course, seriesFrom, toM);
  const knownToM = Math.min(toM, seriesFrom + Math.max(0, series.altM.length - 1) * STEP_M);
  if (knownToM <= fromM) return { features: [], knownToM: fromM };
  // The points are read every 20 m: the known road can end up to a step after the last one, or just before it, where the
  // altitude is held level (altitudeAt) and a climb that goes on seems to end one step sooner.
  const stopsShort = knownToM < toM && knownToM + STEP_M < (options.untilM ?? nominalFinishM(course.route)) - END_MARGIN_M;
  const features: FeatureAhead[] = [];
  for (const f of detectFeatures({ fromM: seriesFrom, stepM: STEP_M, altM: series.altM })) {
    if (f.endM <= fromM) continue;
    const underway = f.startM < fromM;
    const startM = underway ? fromM : f.startM;
    const lengthM = f.endM - startM;
    if (lengthM <= 0) continue;
    // Under way, the rider is on a known stretch: only the part still to ride counts.
    const gainM = underway ? (altitudeAt(course, f.endM) as number) - (altitudeAt(course, fromM) as number) : f.gainM;
    const item: FeatureAhead = { ...f, startM, lengthM, gainM, gradePct: (gainM / lengthM) * 100, underway, inM: startM - fromM };
    if (stopsShort && f.endM > knownToM - 2 * STEP_M) item.cut = true;
    else if (options.powerW !== undefined && options.road) {
      const s = courseSeconds(course, startM, f.endM, options.powerW, options.road);
      if (s !== undefined) item.estS = s;
    }
    features.push(item);
  }
  return { features, knownToM };
}
