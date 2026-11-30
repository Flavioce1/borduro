import type { AthleteProfile } from "../types";

/**
 * Modele de puissance critique a deux parametres.
 * - cp : puissance critique en watts (ce que tu peux tenir tres longtemps)
 * - wPrime : reserve d'energie au-dessus de cp, en joules
 * Relation : puissance = cp + wPrime / duree
 */
export interface CriticalPowerModel {
  cp: number;
  wPrime: number;
}

const T_SHORT = 300; // 5 minutes
const T_LONG = 1200; // 20 minutes

/** Estime cp et wPrime a partir des meilleurs efforts 5 min et 20 min. */
export function fitCriticalPower(profile: AthleteProfile): CriticalPowerModel {
  const { best5min, best20min } = profile;
  if (!(best20min > 0) || !(best5min > best20min)) {
    throw new Error(
      "Profil invalide : il faut best5min > best20min > 0 pour estimer la puissance critique.",
    );
  }
  const wPrime = (best5min - best20min) / (1 / T_SHORT - 1 / T_LONG);
  const cp = best20min - wPrime / T_LONG;
  if (!(cp > 0) || !(wPrime > 0)) {
    throw new Error("Profil incoherent : le modele donne une valeur negative.");
  }
  return { cp, wPrime };
}

/** Duree (secondes) pendant laquelle on tient une puissance depuis une reserve pleine. */
export function timeToExhaustion(model: CriticalPowerModel, power: number): number {
  if (power <= model.cp) return Number.POSITIVE_INFINITY;
  return model.wPrime / (power - model.cp);
}

/** Puissance moyenne qu'on peut tenir pendant une duree donnee depuis une reserve pleine. */
export function sustainablePower(model: CriticalPowerModel, durationS: number): number {
  if (!(durationS > 0)) throw new Error("La duree doit etre positive.");
  return model.cp + model.wPrime / durationS;
}
