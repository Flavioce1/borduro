import type { CriticalPowerModel } from "../engine/criticalPower";
import { assessAttack } from "../engine/assessAttack";

export interface RaceSituation {
  powerNow: number;
  hr?: number;
  speedKmh: number;
  distanceRemainingM: number;
  /** Remaining W' balance in joules (can be negative). */
  balanceJ: number;
}

export type Verdict = "go" | "partial" | "no";

export interface CoachFacts {
  verdict: Verdict;
  targetPower: number;
  /** Recommended attack duration in seconds (to the finish, or the requested duration when the verdict is "go"). */
  attackSeconds: number;
  /** Duration requested in the question ("for 2 min"), if given. */
  targetDurationS?: number;
  remainingS: number;
  balancePercent: number;
  /** Maximum power sustainable to the finish (or over the requested duration when the distance is unknown). */
  maxPowerToFinish: number;
  /** Current heart rate (bpm), if known. */
  hr?: number;
  /** True when the reserve is negative: the profile probably underestimates the rider. */
  profileLikelyLow: boolean;
}

/** Below this duration, an attack is not worth it. */
const MIN_USEFUL_ATTACK_S = 30;

/**
 * Decides from the numbers. The code computes everything; the language model only phrases it.
 */
export function decide(model: CriticalPowerModel, s: RaceSituation, targetPower: number): CoachFacts {
  if (!(s.speedKmh > 0)) throw new Error("Speed must be positive to estimate the remaining time.");
  const remainingS = s.distanceRemainingM / (s.speedKmh / 3.6);
  const a = assessAttack({ model, balanceJ: s.balanceJ, targetPower, remainingS });

  let verdict: Verdict;
  let attackSeconds: number;
  if (a.holdsToFinish) {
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
  };
}

/** Decides for a specific effort duration ("+80 W for 2 min?"), even without a remaining distance. */
export function decideForDuration(
  model: CriticalPowerModel,
  input: { balanceJ: number; hr?: number; remainingS?: number },
  targetPower: number,
  durationS: number,
): CoachFacts {
  if (!(durationS > 0)) throw new Error("Effort duration must be positive.");
  const a = assessAttack({ model, balanceJ: input.balanceJ, targetPower, remainingS: durationS });
  const minUseful = Math.min(MIN_USEFUL_ATTACK_S, Math.max(10, Math.floor(durationS / 2)));

  let verdict: Verdict;
  let attackSeconds: number;
  if (a.holdsToFinish) {
    verdict = "go";
    attackSeconds = durationS;
  } else if (a.maxSeconds >= minUseful) {
    verdict = "partial";
    attackSeconds = Math.floor(a.maxSeconds);
  } else {
    verdict = "no";
    attackSeconds = 0;
  }

  const finishPower =
    input.remainingS !== undefined && input.remainingS > 0
      ? model.cp + Math.max(input.balanceJ, 0) / input.remainingS
      : a.maxPowerToFinish;

  return {
    verdict,
    targetPower,
    attackSeconds: Math.round(attackSeconds),
    targetDurationS: Math.round(durationS),
    remainingS: Math.round(input.remainingS !== undefined && input.remainingS > 0 ? input.remainingS : durationS),
    balancePercent: (input.balanceJ / model.wPrime) * 100,
    maxPowerToFinish: Math.round(finishPower),
    ...(input.hr !== undefined && { hr: Math.round(input.hr) }),
    profileLikelyLow: input.balanceJ < 0,
  };
}
