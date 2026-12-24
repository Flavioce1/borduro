import type { AthleteProfile } from "../types";

/**
 * Two-parameter critical power model.
 * - cp: critical power in watts, the border between a steady effort and one that drains W′. It is held for 20 to 40
 *   minutes in most studies, sometimes over an hour, not for ever
 * - wPrime: W′, the finite work capacity above cp, in joules
 * Relation: power = cp + wPrime / duration, for efforts of about 2 to 20 minutes (see docs/PHYSIOLOGY.md).
 */
export interface CriticalPowerModel {
  cp: number;
  wPrime: number;
}

const T_SHORT = 300; // 5 minutes
const T_LONG = 1200; // 20 minutes

/** Fits cp and wPrime from the best 5-min and 20-min efforts. */
export function fitCriticalPower(profile: AthleteProfile): CriticalPowerModel {
  const { best5min, best20min } = profile;
  if (!(best20min > 0) || !(best5min > best20min)) {
    throw new Error(
      "Invalid profile: critical power needs best5min > best20min > 0.",
    );
  }
  const wPrime = (best5min - best20min) / (1 / T_SHORT - 1 / T_LONG);
  const cp = best20min - wPrime / T_LONG;
  if (!(cp > 0) || !(wPrime > 0)) {
    throw new Error("Inconsistent profile: the model yields a negative value.");
  }
  return { cp, wPrime };
}

/** Limits of a believable W′, in joules: wide on purpose, trained cyclists are mostly between 10 and 30 kJ. */
const W_PRIME_LOW_J = 5_000;
const W_PRIME_HIGH_J = 40_000;

/** Which all-out effort seems to be missing from the rides. */
export type ProfileDoubt = "short-effort" | "long-effort";

/**
 * The model fits any two efforts, all-out or not. When the best 5 minutes barely beat the best 20, or tower over
 * them, W′ says that one of the two was never ridden all-out, rather than something about the rider.
 */
export function profileDoubt({ wPrime }: CriticalPowerModel): ProfileDoubt | undefined {
  if (wPrime < W_PRIME_LOW_J) return "short-effort";
  if (wPrime > W_PRIME_HIGH_J) return "long-effort";
  return undefined;
}

/**
 * Time (seconds) until W′ is empty at a given power, starting full. Infinity at or below cp, where W′ is not what ends
 * the effort: it does not mean that the power can be held for ever.
 */
export function timeToExhaustion(model: CriticalPowerModel, power: number): number {
  if (power <= model.cp) return Number.POSITIVE_INFINITY;
  return model.wPrime / (power - model.cp);
}

/** Mean power that can be sustained for a given duration, starting with a full W′. */
export function sustainablePower(model: CriticalPowerModel, durationS: number): number {
  if (!(durationS > 0)) throw new Error("Duration must be positive.");
  return model.cp + model.wPrime / durationS;
}
