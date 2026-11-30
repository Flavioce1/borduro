import type { CriticalPowerModel } from "../engine/criticalPower";

/** Faits pour "comment je suis ?". Tout est calcule par le code. */
export interface StatusFacts {
  balancePercent: number;
  /** Puissance moyenne 30 s et 5 min (absente si pas assez de mesures). */
  avg30s?: number;
  avg5min?: number;
  /** Puissance critique du profil. */
  cp: number;
  /** Puissance maximale tenable jusqu'a l'arrivee (absente si la distance restante est inconnue). */
  maxPowerToFinish?: number;
  remainingS?: number;
  profileLikelyLow: boolean;
}

export function buildStatusFacts(input: {
  model: CriticalPowerModel;
  balanceJ: number;
  avg30s?: number;
  avg5min?: number;
  remainingS?: number;
}): StatusFacts {
  const { model, balanceJ, avg30s, avg5min, remainingS } = input;
  const facts: StatusFacts = {
    balancePercent: Math.round((balanceJ / model.wPrime) * 100),
    cp: Math.round(model.cp),
    profileLikelyLow: balanceJ < 0,
  };
  if (avg30s !== undefined) facts.avg30s = Math.round(avg30s);
  if (avg5min !== undefined) facts.avg5min = Math.round(avg5min);
  if (remainingS !== undefined && remainingS > 0) {
    facts.remainingS = Math.round(remainingS);
    facts.maxPowerToFinish = Math.round(model.cp + Math.max(balanceJ, 0) / remainingS);
  }
  return facts;
}
