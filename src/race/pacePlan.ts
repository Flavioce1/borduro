import { profileDoubt, type CriticalPowerModel } from "../engine/criticalPower";
import { effortCap, type ShortBests } from "../engine/shortEfforts";
import { WBalanceTracker } from "../engine/wBalance";
import { DEFAULT_RIDE_PARAMS, steadySpeedMs, type RideParams } from "../game/virtualSpeed";
import { detectFeatures } from "./ahead";
import { altitudeAt, altitudesBetween, STEP_M, type CourseProfile } from "./course";

/**
 * A pace plan before the start of a race: the power to aim for on each stretch of the course, the time it takes and
 * the W′ reserve it leaves. Everything is computed here, from the course profile and the rider's power profile; no
 * language model is involved.
 *
 * Method: the course is cut into climbs, descents and the road between them. One base power is chosen for the whole
 * race, raised uphill and lowered downhill (POWER_PER_GRADE), because a watt gains more time where the bike is slow.
 * The base is the highest one that keeps RACE_FLOOR of the reserve until the finale and FINISH_FLOOR on the line, with
 * the reserve tracked as during the race (Skiba). Whatever the reserve still allows then goes into the finale.
 *
 * It is an estimate: a rider alone, from a standing profile, at the speeds of the road-cycling model. The game's draft
 * and the moves of a race are not in it. Where the road or the rider is not known well enough, the answer is the
 * reason why, never a plan built on a guess.
 */

export type PaceSectionKind = "climb" | "descent" | "flat";

export interface PaceSection {
  kind: PaceSectionKind;
  /** The last stretch, ridden with what is left. */
  finale: boolean;
  /** Ride metres. */
  startM: number;
  endM: number;
  gradePct: number;
  /** Power to aim for, whole watts. */
  powerW: number;
  seconds: number;
  /** Share of W′ left at the end of the section, percent. */
  reserveEndPct: number;
}

export interface PacePlan {
  startM: number;
  endM: number;
  sections: PaceSection[];
  seconds: number;
  averageW: number;
  finishReservePct: number;
  /** The course and the reserve along it, for the drawing. */
  points: { m: number; altM: number; reservePct: number }[];
}

export type NoPlanReason =
  | { reason: "no-weight" | "doubtful-profile" | "unknown-route" | "passes-disagree" | "unknown-start" | "too-short" }
  | { reason: "partly-known"; knownM: number };

export type PacePlanResult = { ok: true; plan: PacePlan } | ({ ok: false } & NoPlanReason);

export interface PacePlanInput {
  course?: CourseProfile;
  /** The finish, in ride metres. */
  toM: number;
  model: CriticalPowerModel;
  weightKg?: number;
  bests?: ShortBests;
}

/** Power added per percent of grade, as a share of the base power, and its bounds. */
const POWER_PER_GRADE = 0.025;
const MIN_FACTOR = 0.75;
const MAX_FACTOR = 1.1;
/** Share of W′ kept until the finale, as in the climb alert, then on the line: the model is not exact to the last joule. */
const RACE_FLOOR = 0.25;
const FINISH_FLOOR = 0.1;
/** Length of the finale when the course does not end on a climb, and the most it may exceed the base power. */
const FINALE_M = 1000;
const MAX_FINALE_FACTOR = 1.2;
/** Two features closer than this are one after the other: the road between them is not a section of its own. */
const MIN_FLAT_M = 300;
/** A climb ending this close to the line is the finale. */
const FINISH_MARGIN_M = 300;
/** The first point known within this distance stands for the start (a ride file starts a few metres in). */
const START_MARGIN_M = 200;
/** The distance on screen is rounded to 100 m: it may end just past the known road. */
const END_MARGIN_M = 100;
const MIN_COURSE_M = 1000;
/** Critical power fitted on 5 and 20 minutes is not held for hours: past an hour the plan's average power falls. */
const HOUR_S = 3600;
const MIN_SPEED_MS = 0.5;

const factorOf = (gradePct: number) => Math.min(MAX_FACTOR, Math.max(MIN_FACTOR, 1 + POWER_PER_GRADE * gradePct));

/**
 * The highest average power for a race of `seconds`. Up to an hour the reserve alone decides. Beyond, the average
 * falls from the model's one-hour power along the power law through the rider's own 5 and 20-minute efforts.
 */
function averageCap({ cp, wPrime }: CriticalPowerModel, seconds: number): number {
  if (seconds <= HOUR_S) return Number.POSITIVE_INFINITY;
  const exponent = Math.log((cp + wPrime / 1200) / (cp + wPrime / 300)) / Math.log(4);
  return (cp + wPrime / HOUR_S) * (seconds / HOUR_S) ** exponent;
}

interface Stretch {
  kind: PaceSectionKind;
  finale: boolean;
  /** Indexes in the altitude series. */
  from: number;
  to: number;
  gradePct: number;
}

interface Road {
  fromM: number;
  altM: number[];
  /** Length and grade of the step ending at each index (index 0 unused). */
  runM: number[];
  gradesPct: number[];
}

function roadOf(fromM: number, toM: number, altM: number[]): Road {
  const runM = [0];
  const gradesPct = [0];
  for (let i = 1; i < altM.length; i++) {
    const run = Math.min(STEP_M, toM - (fromM + (i - 1) * STEP_M));
    runM.push(run);
    gradesPct.push((((altM[i] as number) - (altM[i - 1] as number)) / run) * 100);
  }
  return { fromM, altM, runM, gradesPct };
}

/** Climbs, descents and the road between them, from the start to the finish, without a hole. */
function cutCourse(road: Road): Stretch[] {
  const last = road.altM.length - 1;
  const index = (m: number) => Math.min(last, Math.round((m - road.fromM) / STEP_M));
  const cuts: { kind: PaceSectionKind; from: number; to: number }[] = [];
  let at = 0;
  for (const f of detectFeatures({ fromM: road.fromM, stepM: STEP_M, altM: road.altM })) {
    let from = index(f.startM);
    const previous = cuts[cuts.length - 1];
    if ((from - at) * STEP_M >= MIN_FLAT_M) cuts.push({ kind: "flat", from: at, to: from });
    else if (previous) previous.to = from;
    else from = 0;
    at = index(f.endM);
    cuts.push({ kind: f.kind, from, to: at });
  }
  const end = cuts[cuts.length - 1];
  if (end && end.kind !== "flat" && (last - at) * STEP_M < FINISH_MARGIN_M) end.to = last;
  else if (at < last) cuts.push({ kind: "flat", from: at, to: last });

  const finale = cuts[cuts.length - 1] as { kind: PaceSectionKind; from: number; to: number };
  const finaleSteps = FINALE_M / STEP_M;
  if (finale.kind !== "climb" && finale.to - finale.from >= 1.5 * finaleSteps) {
    cuts.push({ ...finale, from: finale.to - finaleSteps });
    finale.to -= finaleSteps;
  }
  return cuts.map((c, i) => {
    let run = 0;
    for (let k = c.from + 1; k <= c.to; k++) run += road.runM[k] as number;
    const rise = (road.altM[c.to] as number) - (road.altM[c.from] as number);
    return { ...c, finale: i === cuts.length - 1, gradePct: (rise / run) * 100 };
  });
}

interface Ride {
  /** Seconds and reserve (joules) at each index of the road. */
  secondsAt: number[];
  balanceAt: number[];
}

/** Rides the course at the power of each stretch. */
function ride(road: Road, stretches: readonly Stretch[], powers: readonly number[], model: CriticalPowerModel, params: RideParams): Ride {
  const reserve = new WBalanceTracker(model);
  const secondsAt = [0];
  const balanceAt = [reserve.remaining];
  let t = 0;
  stretches.forEach((s, k) => {
    const powerW = powers[k] as number;
    for (let i = s.from + 1; i <= s.to; i++) {
      const dt = (road.runM[i] as number) / Math.max(MIN_SPEED_MS, steadySpeedMs(powerW, road.gradesPct[i] as number, params));
      t += dt;
      secondsAt.push(t);
      balanceAt.push(reserve.update(powerW, dt));
    }
  });
  return { secondsAt, balanceAt };
}

/** The highest value of [lo, hi] that passes, for a test that fails above some point; `lo` is taken as passing. */
function highest(lo: number, hi: number, passes: (value: number) => boolean): number {
  if (passes(hi)) return hi;
  while (hi - lo > 0.25) {
    const mid = (lo + hi) / 2;
    if (passes(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** The pace plan of a race from its start to `toM`, or the reason why there is none. */
export function pacePlan({ course, toM, model, weightKg, bests }: PacePlanInput): PacePlanResult {
  if (!course) return { ok: false, reason: "unknown-route" };
  if (course.confidence === "low") return { ok: false, reason: "passes-disagree" };
  if (profileDoubt(model)) return { ok: false, reason: "doubtful-profile" };
  if (weightKg === undefined || !(weightKg > 0)) return { ok: false, reason: "no-weight" };
  if (!(toM >= MIN_COURSE_M)) return { ok: false, reason: "too-short" };

  let fromM = 0;
  while (fromM < START_MARGIN_M && altitudeAt(course, fromM) === undefined) fromM += STEP_M;
  const known = altitudesBetween(course, fromM, toM);
  const knownToM = Math.min(toM, fromM + (known.altM.length - 1) * STEP_M);
  if (known.altM.length < 2) return { ok: false, reason: "unknown-start" };
  if (knownToM < toM - END_MARGIN_M) return { ok: false, reason: "partly-known", knownM: knownToM };

  const road = roadOf(fromM, knownToM, known.altM);
  const stretches = cutCourse(road);
  const params: RideParams = { ...DEFAULT_RIDE_PARAMS, riderKg: weightKg };
  const finale = stretches[stretches.length - 1] as Stretch;
  const end = road.altM.length - 1;
  const run = (powers: readonly number[]) => ride(road, stretches, powers, model, params);

  const holds = (powers: readonly number[], { secondsAt, balanceAt }: Ride): boolean => {
    for (let i = 1; i <= finale.from; i++) if ((balanceAt[i] as number) < RACE_FLOOR * model.wPrime) return false;
    if ((balanceAt[end] as number) < FINISH_FLOOR * model.wPrime) return false;
    const total = secondsAt[end] as number;
    const average = averagePower(stretches, powers, secondsAt);
    return average <= averageCap(model, total) && average <= effortCap(total, bests);
  };

  // Whole watts, as shown: the figures of the plan are those of the powers on screen, not of finer ones.
  const powersAt = (baseW: number) => stretches.map((s) => Math.floor(baseW * factorOf(s.gradePct)));
  const baseW = highest(0.4 * model.cp, 4 * model.cp, (w) => {
    const powers = powersAt(w);
    return holds(powers, run(powers));
  });
  const powers = powersAt(baseW);
  const before = powers.slice(0, -1);
  const planned = powers[powers.length - 1] as number;
  const finaleW = Math.floor(
    highest(planned, Math.max(planned, MAX_FINALE_FACTOR * baseW), (w) => {
      const tried = [...before, Math.floor(w)];
      const ridden = run(tried);
      const seconds = (ridden.secondsAt[end] as number) - (ridden.secondsAt[finale.from] as number);
      return Math.floor(w) <= effortCap(seconds, bests) && holds(tried, ridden);
    }),
  );
  const chosen = [...before, finaleW];
  const { secondsAt, balanceAt } = run(chosen);
  const pct = (i: number) => ((balanceAt[i] as number) / model.wPrime) * 100;
  const metre = (i: number) => Math.min(knownToM, fromM + i * STEP_M);

  return {
    ok: true,
    plan: {
      startM: fromM,
      endM: knownToM,
      sections: stretches.map((s, k) => ({
        kind: s.kind,
        finale: s.finale,
        startM: metre(s.from),
        endM: metre(s.to),
        gradePct: s.gradePct,
        powerW: chosen[k] as number,
        seconds: (secondsAt[s.to] as number) - (secondsAt[s.from] as number),
        reserveEndPct: pct(s.to),
      })),
      seconds: secondsAt[end] as number,
      averageW: averagePower(stretches, chosen, secondsAt),
      finishReservePct: pct(end),
      points: road.altM.map((altM, i) => ({ m: metre(i), altM, reservePct: pct(i) })),
    },
  };
}

function averagePower(stretches: readonly Stretch[], powers: readonly number[], secondsAt: readonly number[]): number {
  const work = stretches.reduce((sum, s, k) => sum + (powers[k] as number) * ((secondsAt[s.to] as number) - (secondsAt[s.from] as number)), 0);
  return work / (secondsAt[secondsAt.length - 1] as number);
}
