import type { AthleteProfile } from "../types";

/**
 * Two-parameter critical power model.
 * - cp: critical power in watts (what you can sustain for a very long time)
 * - wPrime: W′, the finite work capacity above cp, in joules
 * Relation: power = cp + wPrime / duration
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

/** Time to exhaustion (seconds) at a given power, starting with a full W′. */
export function timeToExhaustion(model: CriticalPowerModel, power: number): number {
  if (power <= model.cp) return Number.POSITIVE_INFINITY;
  return model.wPrime / (power - model.cp);
}

/** Mean power that can be sustained for a given duration, starting with a full W′. */
export function sustainablePower(model: CriticalPowerModel, durationS: number): number {
  if (!(durationS > 0)) throw new Error("Duration must be positive.");
  return model.cp + model.wPrime / durationS;
}
