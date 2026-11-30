/**
 * Rassemble les dernieres valeurs des capteurs et dit si chacune est utilisable.
 * Regle du projet : une valeur aberrante ou trop ancienne est signalee, jamais inventee
 * ni remplacee par une estimation.
 */

export type Metric = "power" | "hr" | "cadence";

export type ReadingStatus = "ok" | "missing" | "stale" | "aberrant";

export interface Reading {
  status: ReadingStatus;
  /** Valeur utilisable, uniquement si status === "ok". */
  value?: number;
  /** Derniere valeur recue, meme rejetee (pour l'afficher dans un message d'erreur). */
  lastRaw?: number;
  /** Age de la derniere mesure, en millisecondes. */
  ageMs?: number;
}

/** Bornes physiologiques et delai maximal sans nouvelle mesure. */
export const LIMITS: Record<Metric, { min: number; max: number; staleMs: number }> = {
  power: { min: 0, max: 2500, staleMs: 3000 },
  hr: { min: 30, max: 230, staleMs: 5000 },
  cadence: { min: 0, max: 200, staleMs: 4000 },
};

export class LiveReadings {
  private readonly last = new Map<Metric, { value: number; atMs: number }>();

  set(metric: Metric, value: number, nowMs: number): void {
    this.last.set(metric, { value, atMs: nowMs });
  }

  get(metric: Metric, nowMs: number): Reading {
    const entry = this.last.get(metric);
    if (!entry) return { status: "missing" };
    const ageMs = nowMs - entry.atMs;
    const { min, max, staleMs } = LIMITS[metric];
    if (!Number.isFinite(entry.value) || entry.value < min || entry.value > max) {
      return { status: "aberrant", lastRaw: entry.value, ageMs };
    }
    if (ageMs > staleMs) return { status: "stale", lastRaw: entry.value, ageMs };
    return { status: "ok", value: entry.value, lastRaw: entry.value, ageMs };
  }

  snapshot(nowMs: number): Record<Metric, Reading> {
    return { power: this.get("power", nowMs), hr: this.get("hr", nowMs), cadence: this.get("cadence", nowMs) };
  }
}
