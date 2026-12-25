import type { CriticalPowerModel } from "../engine/criticalPower";
import { assessAttack } from "../engine/assessAttack";
import { maxPowerFor, type ShortBests } from "../engine/shortEfforts";
import { maxPowerOnCourse, type FinishClock } from "../race/timeToFinish";

export interface RaceSituation {
  powerNow: number;
  hr?: number;
  speedKmh: number;
  distanceRemainingM: number;
  /** Remaining W' balance in joules (can be negative). */
  balanceJ: number;
}

export type Verdict = "go" | "partial" | "no";

/**
 * How the time to the finish was estimated: "course", ridden on the known profile ahead at the power considered
 * (src/race/timeToFinish.ts); "speed", distance left ÷ recent speed, the road ahead being unknown.
 */
export type FinishBasis = "course" | "speed";

export interface CoachFacts {
  verdict: Verdict;
  targetPower: number;
  /** Recommended attack duration in seconds (to the finish, or the requested duration when the verdict is "go"). */
  attackSeconds: number;
  /** Duration requested in the question ("for 2 min"), if given; absent when the finish comes first. */
  targetDurationS?: number;
  remainingS: number;
  balancePercent: number;
  /** Maximum power sustainable to the finish (or over the requested duration when the distance is unknown). */
  maxPowerToFinish: number;
  /** Current heart rate (bpm), if known. */
  hr?: number;
  /** True when the reserve is negative: the profile probably underestimates the rider. */
  profileLikelyLow: boolean;
  /** How remainingS was estimated (absent from older clients). */
  finishBasis?: FinishBasis;
}

/** True when the facts are about the duration asked about: the time to a finish is not known, and must not be named. */
export const withoutFinish = (f: CoachFacts) => f.targetDurationS !== undefined && f.remainingS === f.targetDurationS;

/** Below this duration, an attack is not worth it. */
const MIN_USEFUL_ATTACK_S = 30;

/** The rider reads whole watts: after "267 W max to the finish", worked out as 266.7, "can I hold 267 W?" is a yes. */
export const sameWatts = (powerW: number, maxPowerW: number) => Math.round(powerW) === Math.round(maxPowerW);

/**
 * Decides from the numbers. The code computes everything; the language model only phrases it.
 *
 * With a `clock` (the time to the finish on the known road, as a function of the power held), the attack is checked
 * against the time it takes at the target power, the highest power to the finish solves P = CP + W′bal / time(P),
 * and the time reported is the time at that power. Without one, the time is distance left ÷ speed, as if the road
 * ahead were like the road behind.
 */
export function decide(model: CriticalPowerModel, s: RaceSituation, targetPower: number, clock?: FinishClock, bests?: ShortBests): CoachFacts {
  if (clock) return decideOnCourse(model, s, targetPower, clock, bests);
  if (!(s.speedKmh > 0)) throw new Error("Speed must be positive to estimate the remaining time.");
  const remainingS = s.distanceRemainingM / (s.speedKmh / 3.6);
  const a = assessAttack({ model, balanceJ: s.balanceJ, targetPower, remainingS, bests });

  let verdict: Verdict;
  let attackSeconds: number;
  if (a.holdsToFinish || sameWatts(targetPower, a.maxPowerToFinish)) {
    verdict = "go";
    attackSeconds = remainingS;
  } else if (a.maxSeconds >= MIN_USEFUL_ATTACK_S) {
    verdict = "partial";
    attackSeconds = Math.floor(a.maxSeconds);
  } else {
    verdict = "no";
    attackSeconds = 0;
  }

  return {
    verdict,
    targetPower,
    attackSeconds,
    remainingS: Math.round(remainingS),
    balancePercent: (s.balanceJ / model.wPrime) * 100,
    maxPowerToFinish: Math.round(a.maxPowerToFinish),
    ...(s.hr !== undefined && { hr: Math.round(s.hr) }),
    profileLikelyLow: s.balanceJ < 0,
    finishBasis: "speed",
  };
}

function decideOnCourse(model: CriticalPowerModel, s: RaceSituation, targetPower: number, clock: FinishClock, bests?: ShortBests): CoachFacts {
  const atTarget = clock(targetPower);
  const a = assessAttack({ model, balanceJ: s.balanceJ, targetPower, remainingS: atTarget, bests });
  const maxPower = Math.max(maxPowerOnCourse(model, s.balanceJ, clock, bests), a.holdsToFinish ? targetPower : 0);
  const holds = a.holdsToFinish || sameWatts(targetPower, maxPower);
  const verdict: Verdict = holds ? "go" : a.maxSeconds >= MIN_USEFUL_ATTACK_S ? "partial" : "no";
  return {
    verdict,
    targetPower,
    attackSeconds: verdict === "go" ? atTarget : verdict === "partial" ? Math.floor(a.maxSeconds) : 0,
    remainingS: Math.round(clock(maxPower)),
    balancePercent: (s.balanceJ / model.wPrime) * 100,
    maxPowerToFinish: Math.round(maxPower),
    ...(s.hr !== undefined && { hr: Math.round(s.hr) }),
    profileLikelyLow: s.balanceJ < 0,
    finishBasis: "course",
  };
}

/** Decides for a specific effort duration ("+80 W for 2 min?"), even without a remaining distance. */
export function decideForDuration(
  model: CriticalPowerModel,
  input: { balanceJ: number; hr?: number; remainingS?: number },
  targetPower: number,
  durationS: number,
  bests?: ShortBests,
): CoachFacts {
  if (!(durationS > 0)) throw new Error("Effort duration must be positive.");
  // The race ends before that duration does: the effort is judged to the line, and named so.
  const toFinish = input.remainingS !== undefined && input.remainingS > 0 && input.remainingS < durationS;
  const effortS = toFinish ? (input.remainingS as number) : durationS;
  const a = assessAttack({ model, balanceJ: input.balanceJ, targetPower, remainingS: effortS, bests });
  const minUseful = Math.min(MIN_USEFUL_ATTACK_S, Math.max(10, Math.floor(effortS / 2)));

  let verdict: Verdict;
  let attackSeconds: number;
  if (a.holdsToFinish || sameWatts(targetPower, a.maxPowerToFinish)) {
    verdict = "go";
    attackSeconds = effortS;
  } else if (a.maxSeconds >= minUseful) {
    verdict = "partial";
    attackSeconds = Math.floor(a.maxSeconds);
  } else {
    verdict = "no";
    attackSeconds = 0;
  }

  const finishPower =
    input.remainingS !== undefined && input.remainingS > 0
      ? maxPowerFor(model, input.balanceJ, input.remainingS, bests)
      : a.maxPowerToFinish;

  return {
    verdict,
    targetPower,
    attackSeconds: Math.round(attackSeconds),
    ...(!toFinish && { targetDurationS: Math.round(durationS) }),
    remainingS: Math.round(input.remainingS !== undefined && input.remainingS > 0 ? input.remainingS : durationS),
    balancePercent: (input.balanceJ / model.wPrime) * 100,
    maxPowerToFinish: Math.round(finishPower),
    ...(input.hr !== undefined && { hr: Math.round(input.hr) }),
    profileLikelyLow: input.balanceJ < 0,
  };
}
