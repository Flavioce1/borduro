import type { CriticalPowerModel } from "../engine/criticalPower";
import { assessAttack } from "../engine/assessAttack";

export interface RaceSituation {
  powerNow: number;
  hr?: number;
  speedKmh: number;
  distanceRemainingM: number;
  /** Reserve W' restante en joules (peut etre negative). */
  balanceJ: number;
}

export type Verdict = "go" | "partial" | "no";

export interface CoachFacts {
  verdict: Verdict;
  targetPower: number;
  /** Duree d'attaque conseillee en secondes (jusqu'a l'arrivee ou la duree demandee si verdict "go"). */
  attackSeconds: number;
  /** Duree demandee dans la question ("pendant 2 min"), si precisee. */
  targetDurationS?: number;
  remainingS: number;
  balancePercent: number;
  /** Puissance maximale tenable jusqu'a l'arrivee (ou sur la duree demandee si distance inconnue). */
  maxPowerToFinish: number;
  /** Frequence cardiaque actuelle (bpm), si connue. */
  hr?: number;
  /** Vrai si la reserve est negative : le profil sous-estime probablement l'athlete. */
  profileLikelyLow: boolean;
}

/** En dessous de cette duree, une attaque ne vaut pas le coup. */
const MIN_USEFUL_ATTACK_S = 30;

/**
 * Decide chiffres a l'appui. Le code calcule tout ; le modele de langage ne fait que formuler.
 */
export function decide(model: CriticalPowerModel, s: RaceSituation, targetPower: number): CoachFacts {
  if (!(s.speedKmh > 0)) throw new Error("La vitesse doit etre positive pour estimer le temps restant.");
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

/** Decide pour une duree d'effort precise ("+80 W pendant 2 min ?"), meme sans distance restante. */
export function decideForDuration(
  model: CriticalPowerModel,
  input: { balanceJ: number; hr?: number; remainingS?: number },
  targetPower: number,
  durationS: number,
): CoachFacts {
  if (!(durationS > 0)) throw new Error("La duree d'effort doit etre positive.");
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
