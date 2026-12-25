import type { CriticalPowerModel } from "../engine/criticalPower";
import { maxPowerFor, shortLimitKnown, type ShortBests } from "../engine/shortEfforts";
import { boundedBalance } from "./live";

/** Facts for "how am I doing?". Everything is computed by the code. */
export interface StatusFacts {
  balancePercent: number;
  /** 30 s and 5 min average power (absent when there are not enough readings). */
  avg30s?: number;
  avg5min?: number;
  /** Current heart rate (bpm), if available. */
  hr?: number;
  /** Critical power from the profile. */
  cp: number;
  /** Maximum power sustainable to the finish (absent when the remaining distance is unknown, or the maximum itself). */
  maxPowerToFinish?: number;
  remainingS?: number;
  /** Recent 7-day volume (e.g. from Strava), in km, if known. */
  recentWeekKm?: number;
  profileLikelyLow: boolean;
}

export function buildStatusFacts(input: {
  model: CriticalPowerModel;
  balanceJ: number;
  avg30s?: number;
  avg5min?: number;
  hr?: number;
  remainingS?: number;
  recentWeekKm?: number;
  bests?: ShortBests;
}): StatusFacts {
  const { model, balanceJ, avg30s, avg5min, hr, remainingS, recentWeekKm, bests } = input;
  const facts: StatusFacts = {
    balancePercent: boundedBalance((balanceJ / model.wPrime) * 100),
    cp: Math.round(model.cp),
    profileLikelyLow: balanceJ < 0,
  };
  if (avg30s !== undefined) facts.avg30s = Math.round(avg30s);
  if (avg5min !== undefined) facts.avg5min = Math.round(avg5min);
  if (hr !== undefined) facts.hr = Math.round(hr);
  if (recentWeekKm !== undefined && recentWeekKm >= 0) facts.recentWeekKm = Math.round(recentWeekKm);
  if (remainingS !== undefined && remainingS > 0) {
    facts.remainingS = Math.round(remainingS);
    if (shortLimitKnown(remainingS, bests)) facts.maxPowerToFinish = Math.round(maxPowerFor(model, balanceJ, remainingS, bests));
  }
  return facts;
}
