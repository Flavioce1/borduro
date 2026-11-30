import type { AthleteProfile } from "./types";
import type { PowerCurvePoint } from "./engine/powerCurve";

export interface ProfileOptions {
  /** Coefficient applique aux records (0.5 a 1). 0.95 = on reste 5 % sous les meilleurs chiffres. */
  safety?: number;
  /** Records connus par ailleurs (ex. sorties exterieures), fusionnes en gardant le meilleur. */
  extra?: { best5min?: number; best20min?: number };
}

/** Construit le profil du modele CP a partir de la courbe de puissance (secondes -> watts). */
export function profileFromCurve(
  curve: readonly PowerCurvePoint[],
  { safety = 0.95, extra = {} }: ProfileOptions = {},
): AthleteProfile {
  if (!(safety > 0.5 && safety <= 1)) throw new Error("Le coefficient de securite doit etre entre 0.5 et 1.");
  const at = (s: number) => curve.find((p) => p.windowS === s)?.watts;
  const p5 = Math.max(at(300) ?? 0, extra.best5min ?? 0);
  const p20 = Math.max(at(1200) ?? 0, extra.best20min ?? 0);
  if (p5 <= 0 || p20 <= 0) throw new Error("Il manque un effort de 5 min ou de 20 min.");
  return { best5min: p5 * safety, best20min: p20 * safety };
}
