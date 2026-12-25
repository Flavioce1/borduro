import type { CriticalPowerModel } from "../engine/criticalPower";
import { maxPowerFor, type ShortBests } from "../engine/shortEfforts";
import { steadySpeedMs, type CalibrationPoint, type RideParams } from "../game/virtualSpeed";
import { altitudesBetween, covers, END_MARGIN_M, type CourseProfile } from "./course";

/**
 * Time to the finish on the road ahead, rather than distance left ÷ current speed.
 *
 * Method: the remaining profile is cut in 20 m steps; on each one the speed is the steady speed of the road-cycling
 * model (src/game/virtualSpeed.ts) at the power considered, on that step's grade, for the rider's weight, multiplied
 * by a ratio fitted on the ride so far. The time is the sum of step length ÷ speed. Inertia is left out (a short
 * kicker is ridden at its steady speed, not carried over on momentum), and so is any change of draft ahead.
 * The clock to the finish is asked for a dozen powers in a row, so it first puts the steps together by grade: a long
 * road asks for no more speeds than a short one (see byGrade).
 *
 * Calibration: the game is faster than the model in a group (draft) and has its own bike and rider physics. The
 * ratio is the model's time over the road actually ridden, at the power actually ridden (30-second average), divided
 * by the time it took, over the last minutes of the ride: one number that absorbs draft and model error, applied
 * evenly to the road ahead (draft helps less on a climb than on the flat, so the estimate is slightly optimistic on a
 * climbing finish ridden in a group).
 */

export interface RoadModel {
  /** Rider (from the settings) and bike. */
  params: RideParams;
  /** Game speed ÷ model speed, fitted on the ride so far (see calibrateSpeed). */
  speedRatio: number;
}

export interface SpeedCalibration {
  ratio: number;
  /** Seconds of riding the ratio was fitted on. */
  seconds: number;
}

/** Below this the bike is taken as stopped (waiting in a start pen, a crash): those seconds are left out. */
const MOVING_MS = 2;
/** A step slower than this is held at it: a stall is not a finish time. */
const MIN_SPEED_MS = 0.5;
/** Power averaged over this window drives the model's speed: speed does not follow each second's power. */
const POWER_WINDOW_S = 30;
/** Minutes of riding needed, and the window the ratio is fitted on (the group around changes during a race). */
const MIN_CALIBRATION_S = 180;
export const CALIBRATION_WINDOW_S = 1800;
/** A ratio outside these bounds means the data or the weight is wrong: no calibration rather than a wild one. */
const RATIO_BOUNDS = { min: 0.6, max: 2 };

/**
 * Fits the speed ratio on the last `windowS` seconds of the ride (calibration points from the game's ride file).
 * Returns undefined with too little riding or an implausible ratio.
 */
export function calibrateSpeed(points: readonly CalibrationPoint[], params: RideParams, windowS = CALIBRATION_WINDOW_S): SpeedCalibration | undefined {
  const last = points[points.length - 1];
  if (!last) return undefined;
  const from = last.t - windowS;
  let modelS = 0;
  let realS = 0;
  // Trailing power average over POWER_WINDOW_S, kept with a running sum.
  let sum = 0;
  let lo = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i] as CalibrationPoint;
    sum += p.powerW;
    while ((points[lo] as CalibrationPoint).t <= p.t - POWER_WINDOW_S) sum -= (points[lo++] as CalibrationPoint).powerW;
    if (i === 0 || p.t < from) continue;
    const prev = points[i - 1] as CalibrationPoint;
    const dt = p.t - prev.t;
    const dd = p.distanceM - prev.distanceM;
    if (dt <= 0 || dt > 4 || dd <= 0 || p.speedMs < MOVING_MS) continue;
    const v = steadySpeedMs(sum / (i - lo + 1), p.gradePercent, params);
    if (v < MIN_SPEED_MS) continue;
    modelS += dd / v;
    realS += dt;
  }
  if (realS < MIN_CALIBRATION_S) return undefined;
  const ratio = modelS / realS;
  if (!(ratio >= RATIO_BOUNDS.min && ratio <= RATIO_BOUNDS.max)) return undefined;
  return { ratio: Math.round(ratio * 1000) / 1000, seconds: Math.round(realS) };
}

/** The steps of a road: their lengths, and the grade (percent) of each one. */
interface Grades {
  stepsM: number[];
  gradesPct: number[];
}

/**
 * Grades (percent) of each step between two ride distances, or undefined when part of the road is unknown. The last
 * END_MARGIN_M can be: the road goes on there as it rose or fell over its last 100 m.
 */
export function gradesBetween(course: CourseProfile, fromM: number, toM: number): Grades | undefined {
  if (!(toM > fromM) || !covers(course, fromM, toM - END_MARGIN_M)) return undefined;
  const { altM, stepM } = altitudesBetween(course, fromM, toM);
  const last = altM.length - 1;
  if (last < 1) return undefined;
  const stepsM: number[] = [];
  const gradesPct: number[] = [];
  for (let i = 1; i <= last; i++) {
    const run = Math.min(stepM, toM - (fromM + (i - 1) * stepM));
    if (run <= 0) break;
    stepsM.push(run);
    gradesPct.push((((altM[i] as number) - (altM[i - 1] as number)) / run) * 100);
  }
  const unknownM = toM - (fromM + last * stepM);
  if (unknownM > 0) {
    const back = Math.min(last, 5);
    stepsM.push(unknownM);
    gradesPct.push((((altM[last] as number) - (altM[last - back] as number)) / (back * stepM)) * 100);
  }
  return { stepsM, gradesPct };
}

/** Width of a class of grades, in percent: at a power a rider holds, the time stays within half a second of the sum over every step. */
const GRADE_CLASS_PCT = 0.05;

/**
 * The same road with its steps put together by grade, since its time depends on how much of it there is at each grade,
 * not on where. Each class is ridden at the mean grade of its steps. 250 km then hold about 300 classes instead of
 * 12,500 steps.
 */
function byGrade({ stepsM, gradesPct }: Grades): Grades {
  const classes = new Map<number, { lengthM: number; sum: number }>();
  for (let i = 0; i < stepsM.length; i++) {
    const lengthM = stepsM[i] as number;
    const gradePct = gradesPct[i] as number;
    const key = Math.round(gradePct / GRADE_CLASS_PCT);
    const same = classes.get(key) ?? { lengthM: 0, sum: 0 };
    same.lengthM += lengthM;
    same.sum += lengthM * gradePct;
    classes.set(key, same);
  }
  const all = [...classes.values()];
  return { stepsM: all.map((c) => c.lengthM), gradesPct: all.map((c) => c.sum / c.lengthM) };
}

/** Seconds to ride a stretch of known grades at a steady power. */
export function secondsOnGrades(grades: { stepsM: readonly number[]; gradesPct: readonly number[] }, powerW: number, road: RoadModel): number {
  let s = 0;
  for (let i = 0; i < grades.stepsM.length; i++) {
    const v = road.speedRatio * steadySpeedMs(powerW, grades.gradesPct[i] as number, road.params);
    s += (grades.stepsM[i] as number) / Math.max(v, MIN_SPEED_MS);
  }
  return s;
}

/** Seconds from `fromM` to `toM` (ride metres) at `powerW`, or undefined when the road is not known all the way. */
export function courseSeconds(course: CourseProfile, fromM: number, toM: number, powerW: number, road: RoadModel): number | undefined {
  const grades = gradesBetween(course, fromM, toM);
  return grades && secondsOnGrades(grades, powerW, road);
}

/** The time to the finish as a function of the power held, on a known road. */
export type FinishClock = (powerW: number) => number;

export function finishClock(course: CourseProfile | undefined, fromM: number, toM: number, road: RoadModel | undefined): FinishClock | undefined {
  if (!course || !road) return undefined;
  const steps = gradesBetween(course, fromM, toM);
  if (!steps) return undefined;
  const grades = byGrade(steps);
  const cache = new Map<number, number>();
  return (powerW) => {
    const key = Math.round(powerW * 10) / 10;
    let s = cache.get(key);
    if (s === undefined) {
      s = secondsOnGrades(grades, key, road);
      cache.set(key, s);
    }
    return s;
  };
}

/** Bounds of the search for a power, in watts and as a share of critical power. */
const MAX_SEARCH_W = 3000;
const MIN_SEARCH_CP = 0.2;

/**
 * The highest power that can be held to the finish on this road: P such that P is the highest power for time(P), with
 * the limits of short and long efforts read for that same time. The time falls as the power rises, so the answer is
 * found by bisection, above CP or below it.
 */
export function maxPowerOnCourse(model: CriticalPowerModel, balanceJ: number, clock: FinishClock, bests?: ShortBests): number {
  const gap = (p: number) => p - maxPowerFor(model, balanceJ, clock(p), bests);
  const atCp = gap(model.cp);
  if (atCp === 0) return model.cp;
  let lo = atCp < 0 ? model.cp : MIN_SEARCH_CP * model.cp;
  let hi = atCp < 0 ? MAX_SEARCH_W : model.cp;
  if (gap(hi) <= 0) return hi;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (gap(mid) < 0) lo = mid;
    else hi = mid;
  }
  return lo;
}
