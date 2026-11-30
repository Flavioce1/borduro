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
  /** Duree d'attaque conseillee en secondes (jusqu'a l'arrivee si verdict "go"). */
  attackSeconds: number;
  remainingS: number;
  balancePercent: number;
  /** Puissance maximale tenable jusqu'a l'arrivee. */
  maxPowerToFinish: number;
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
    profileLikelyLow: s.balanceJ < 0,
  };
}
