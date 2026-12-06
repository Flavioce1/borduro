import type { CriticalPowerModel } from "./criticalPower";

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
}): AttackAssessment {
  const { model, balanceJ, targetPower, remainingS } = input;
  if (!(remainingS > 0)) throw new Error("Remaining time must be positive.");

  const usable = Math.max(balanceJ, 0);
  const over = targetPower - model.cp;
  const maxSeconds = over <= 0 ? Number.POSITIVE_INFINITY : usable / over;
  const maxPowerToFinish = model.cp + usable / remainingS;

  return {
    targetPower,
    maxSeconds,
    holdsToFinish: maxSeconds >= remainingS,
    maxPowerToFinish,
  };
}
