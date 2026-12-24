import { featuresAhead } from "./ahead";
import { altitudeAt, STEP_M, type CourseProfile } from "./course";

/**
 * The relief strip of the race window: the altitude from the start of the race to its finish (one lap in a ride),
 * the rider's place on it and the next climb. Computed from the course profile only: a road nobody rode is left out
 * of the drawing, never drawn flat.
 */

/** Points of the drawing: about one every 2 px of the race window. */
const POINTS = 160;
/** A flat course must look flat: the drawing never stretches less than this over its whole height, in metres. */
const MIN_RANGE_M = 40;
/** With less known road ahead than this (and the finish further), the strip has nothing useful to show. */
const MIN_AHEAD_M = 1000;
/** An earlier ride can stop just short of the finish. */
const FINISH_MARGIN_M = 100;

export interface ReliefWindow {
  /** Stretch of road drawn, in ride metres. */
  fromM: number;
  toM: number;
}

/** A point of the drawing: x from 0 (start) to 1 (end), y from 0 (lowest) to 1 (top of the drawing). */
export interface ReliefPoint {
  x: number;
  y: number;
}

export interface NextClimb {
  /** Ride metres; `startM` is the rider's position once on the climb. */
  startM: number;
  endM: number;
  /** Distance to its foot, 0 once on it. */
  inM: number;
  /** Length and average grade of what is left to climb. */
  lengthM: number;
  gradePct: number;
  underway: boolean;
}

/** The race from its start to its finish; in a ride, which has no finish, the lap under way (the first with its lead-in). */
export function reliefWindow(course: CourseProfile, positionM: number, race?: { distanceM: number; remainingM: number }): ReliefWindow {
  if (race) {
    const toM = positionM + race.remainingM;
    return { fromM: Math.max(0, toM - race.distanceM), toM };
  }
  const { leadinM, routeM } = course.route;
  const lap = Math.max(0, Math.floor((positionM - leadinM) / routeM));
  return { fromM: lap === 0 ? 0 : leadinM + lap * routeM, toM: leadinM + (lap + 1) * routeM };
}

/** True when the strip can show the road ahead: a trusted profile that holds more than the road just ridden. */
export function hasRelief(course: CourseProfile, positionM: number, { toM }: ReliefWindow): boolean {
  if (course.confidence === "low") return false;
  // One pass and nothing left to check it against: the first lap of this very ride, on a route never ridden before.
  if (course.passes === 1 && course.confidence === "high") return false;
  const neededM = Math.min(MIN_AHEAD_M, toM - positionM - FINISH_MARGIN_M);
  let knownM = 0;
  for (let m = positionM + STEP_M; m <= toM && knownM < neededM; m += STEP_M) {
    if (altitudeAt(course, m) !== undefined) knownM += STEP_M;
  }
  return knownM >= neededM;
}

/** The known stretches of the drawing, in order; a hole between two of them is road nobody rode. */
export function reliefLines(course: CourseProfile, { fromM, toM }: ReliefWindow): ReliefPoint[][] {
  if (!(toM > fromM)) return [];
  const runs: { x: number; altM: number }[][] = [];
  let run: { x: number; altM: number }[] | undefined;
  for (let i = 0; i <= POINTS; i++) {
    const x = i / POINTS;
    const altM = altitudeAt(course, fromM + x * (toM - fromM));
    if (altM === undefined) {
      run = undefined;
      continue;
    }
    if (!run) runs.push((run = []));
    run.push({ x, altM });
  }
  const known = runs.flat().map((p) => p.altM);
  const lowM = Math.min(...known);
  const rangeM = Math.max(MIN_RANGE_M, Math.max(...known) - lowM);
  return runs.filter((r) => r.length > 1).map((r) => r.map((p) => ({ x: p.x, y: (p.altM - lowM) / rangeM })));
}

/**
 * The next climb before the end of the drawing, or the one the rider is on. "none" when the road is known to the end
 * and does not climb; undefined when that cannot be said.
 */
export function nextClimbIn(course: CourseProfile, positionM: number, { toM }: ReliefWindow): NextClimb | "none" | undefined {
  const { features, knownToM } = featuresAhead(course, positionM, Math.max(0, toM - positionM));
  const climb = features.find((f) => f.kind === "climb");
  if (climb) {
    const { startM, endM, inM, lengthM, gradePct, underway } = climb;
    return { startM, endM, inM, lengthM, gradePct, underway };
  }
  return knownToM > positionM && knownToM >= toM - FINISH_MARGIN_M ? "none" : undefined;
}
