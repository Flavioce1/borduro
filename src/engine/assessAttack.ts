import type { CriticalPowerModel } from "./criticalPower";
import { LONG_EFFORT_S, longEffortSeconds } from "./longEfforts";
import { believableSeconds, maxPowerFor, type ShortBests } from "./shortEfforts";

export interface AttackAssessment {
  /** Target power in watts. */
  targetPower: number;
  /** Longest time this power can be held with the current W′ balance (seconds). */
  maxSeconds: number;
  /** True if the W′ balance lets you hold this power to the finish. */
  holdsToFinish: boolean;
  /** Highest power that can be held to the finish, in watts. */
  maxPowerToFinish: number;
}

/**
 * Gives a numeric answer to "can I attack at X watts?".
 * The code does the maths; the language model only phrases the result.
 */
export function assessAttack(input: {
  model: CriticalPowerModel;
  balanceJ: number;
  targetPower: number;
  remainingS: number;
  /** The rider's best short efforts, which limit what the model promises under two minutes. */
  bests?: ShortBests;
}): AttackAssessment {
  const { model, balanceJ, targetPower, remainingS, bests } = input;
  if (!(remainingS > 0)) throw new Error("Remaining time must be positive.");

  const usable = Math.max(balanceJ, 0);
  const over = targetPower - model.cp;
  const fromReserve = over <= 0 ? Number.POSITIVE_INFINITY : Math.min(usable / over, believableSeconds(targetPower, bests));
  // Only a finish more than an hour away brings in the limit of long efforts: under critical power, nearer, there is none.
  const maxSeconds = remainingS > LONG_EFFORT_S ? Math.min(fromReserve, longEffortSeconds(model, targetPower)) : fromReserve;
  const holdsToFinish = maxSeconds >= remainingS;
  // Without the rider's short bests the maximum is held back (see maxPowerFor), never under a power that holds.
  const maxPowerToFinish = Math.max(maxPowerFor(model, balanceJ, remainingS, bests), holdsToFinish ? targetPower : 0);

  return {
    targetPower,
    maxSeconds,
    holdsToFinish,
    maxPowerToFinish,
  };
}
