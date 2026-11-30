import type { CriticalPowerModel } from "./criticalPower";

export interface AttackAssessment {
  /** Puissance visee en watts. */
  targetPower: number;
  /** Duree maximale tenable a cette puissance avec la reserve actuelle (secondes). */
  maxSeconds: number;
  /** Vrai si la reserve permet de tenir jusqu'a l'arrivee a cette puissance. */
  holdsToFinish: boolean;
  /** Puissance maximale tenable jusqu'a l'arrivee, en watts. */
  maxPowerToFinish: number;
}

/**
 * Repond de facon chiffree a "puis-je attaquer a X watts ?".
 * C'est le code qui calcule ; le modele de langage ne fait que formuler le resultat.
 */
export function assessAttack(input: {
  model: CriticalPowerModel;
  balanceJ: number;
  targetPower: number;
  remainingS: number;
}): AttackAssessment {
  const { model, balanceJ, targetPower, remainingS } = input;
  if (!(remainingS > 0)) throw new Error("Le temps restant doit etre positif.");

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
