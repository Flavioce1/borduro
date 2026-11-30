import type { Sample } from "../types";

/**
 * Convertit des mesures horodatees en une puissance par seconde (grille reguliere de 1 s).
 * Les secondes sans mesure (pauses, coupures) comptent pour 0 W : c'est prudent,
 * une pause au milieu d'un effort fait baisser sa moyenne au lieu de la gonfler.
 */
export function toPerSecondPower(samples: readonly Sample[]): number[] {
  if (samples.length === 0) return [];
  const sorted = [...samples].sort((a, b) => a.t - b.t);
  const last = sorted[sorted.length - 1] as Sample;
  const length = Math.floor(last.t) + 1;
  const out = new Array<number>(length).fill(0);
  for (const s of sorted) {
    const i = Math.floor(s.t);
    if (i >= 0 && i < length) out[i] = Math.max(0, s.power);
  }
  return out;
}

/**
 * Meilleure puissance moyenne sur une fenetre de `windowS` secondes.
 * Renvoie undefined si l'activite est plus courte que la fenetre.
 */
export function bestAverage(powerPerSecond: readonly number[], windowS: number): number | undefined {
  if (!Number.isInteger(windowS) || windowS <= 0) {
    throw new Error("La fenetre doit etre un nombre entier de secondes positif.");
  }
  const n = powerPerSecond.length;
  if (n < windowS) return undefined;

  let sum = 0;
  for (let i = 0; i < windowS; i++) sum += powerPerSecond[i] as number;
  let best = sum;
  for (let i = windowS; i < n; i++) {
    sum += (powerPerSecond[i] as number) - (powerPerSecond[i - windowS] as number);
    if (sum > best) best = sum;
  }
  return best / windowS;
}

export interface PowerCurvePoint {
  windowS: number;
  watts: number;
}

/** Courbe de puissance : meilleure moyenne pour chaque duree demandee (celles possibles seulement). */
export function powerCurve(
  powerPerSecond: readonly number[],
  windows: readonly number[] = [5, 60, 300, 1200],
): PowerCurvePoint[] {
  const points: PowerCurvePoint[] = [];
  for (const windowS of windows) {
    const watts = bestAverage(powerPerSecond, windowS);
    if (watts !== undefined) points.push({ windowS, watts });
  }
  return points;
}

/** Fusionne plusieurs courbes en gardant le meilleur de chaque duree. */
export function mergeCurves(curves: readonly (readonly PowerCurvePoint[])[]): PowerCurvePoint[] {
  const best = new Map<number, number>();
  for (const curve of curves) {
    for (const p of curve) {
      const current = best.get(p.windowS);
      if (current === undefined || p.watts > current) best.set(p.windowS, p.watts);
    }
  }
  return [...best.entries()]
    .map(([windowS, watts]) => ({ windowS, watts }))
    .sort((a, b) => a.windowS - b.windowS);
}
