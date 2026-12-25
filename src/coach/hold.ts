import type { CriticalPowerModel } from "../engine/criticalPower";
import { longEffortSeconds } from "../engine/longEfforts";
import { believableSeconds, maxPowerFor, MODEL_FROM_S, shortLimitKnown, type ShortBests } from "../engine/shortEfforts";
import { sameWatts, type Verdict } from "./decide";
import { MAX_DURATION_S } from "./live";

/**
 * "How long can I hold this?" and "how hard can I keep going?": the questions of a ride without a finish line
 * (and of a race too). Everything is computed from the CP model and the current W′ balance.
 */
export interface HoldFacts {
  verdict: Verdict;
  /** Power assessed, in watts: the current effort, or a power named in the question. */
  powerW: number;
  /** True when powerW is the rider's current effort (30-second average). */
  current: boolean;
  /** Seconds until the reserve is empty at powerW; absent at or below CP, where the reserve does not limit. */
  holdS?: number;
  /** Duration asked about, or assumed (time to the finish in a race, 20 minutes in a ride). */
  durationS?: number;
  durationAssumed?: boolean;
  /** Highest power sustainable for durationS from the current reserve. */
  maxPowerW?: number;
}

/** Holding a power this long counts as "you can keep it". */
export const LONG_HOLD_S = 20 * 60;
/** Default horizon of "how hard can I keep going?" in a ride. */
export const RIDE_HORIZON_S = 20 * 60;
const MIN_USEFUL_S = 30;

/**
 * Seconds `powerW` can be held: until the reserve is empty, within the limits of short and long efforts. Infinity at or
 * below CP.
 */
export function holdSeconds(model: CriticalPowerModel, balanceJ: number, powerW: number, bests?: ShortBests): number {
  const over = powerW - model.cp;
  if (over <= 0) return Number.POSITIVE_INFINITY;
  return Math.min(Math.max(balanceJ, 0) / over, believableSeconds(powerW, bests), longEffortSeconds(model, powerW));
}

/** How long a power can be held: "go" for 20 minutes or more, "partial" from 30 seconds, "no" below. */
export function decideHold(model: CriticalPowerModel, balanceJ: number, powerW: number, current: boolean, bests?: ShortBests): HoldFacts {
  const hold = holdSeconds(model, balanceJ, powerW, bests);
  const holdS = Number.isFinite(hold) ? Math.round(hold) : undefined;
  const verdict: Verdict = hold >= LONG_HOLD_S ? "go" : hold >= MIN_USEFUL_S ? "partial" : "no";
  return {
    verdict,
    powerW: Math.round(powerW),
    current,
    ...(holdS !== undefined && holdS <= MAX_DURATION_S && { holdS }),
  };
}

/**
 * The highest power for a duration, compared with the current effort: "go" when the rider is at or under it,
 * "partial" when within 10 % over it, "no" beyond.
 */
export function decideHorizon(
  model: CriticalPowerModel,
  balanceJ: number,
  currentW: number,
  askedS: number,
  assumed: boolean,
  bests?: ShortBests,
): HoldFacts {
  // Nothing is known of a shorter effort: the answer is then about two minutes, and says so.
  const durationS = shortLimitKnown(askedS, bests) ? askedS : MODEL_FROM_S;
  const maxPowerW = maxPowerFor(model, balanceJ, durationS, bests);
  const verdict: Verdict = currentW <= maxPowerW || sameWatts(currentW, maxPowerW) ? "go" : currentW <= 1.1 * maxPowerW ? "partial" : "no";
  const hold = holdSeconds(model, balanceJ, currentW, bests);
  const holdS = Number.isFinite(hold) ? Math.round(hold) : undefined;
  return {
    verdict,
    powerW: Math.round(currentW),
    current: true,
    ...(holdS !== undefined && holdS <= MAX_DURATION_S && { holdS }),
    // On the finish line the time left rounds to nothing.
    durationS: Math.max(1, Math.round(durationS)),
    ...(assumed && { durationAssumed: true }),
    maxPowerW: Math.round(maxPowerW),
  };
}
