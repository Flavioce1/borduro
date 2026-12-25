/**
 * Holds the latest sensor values and says whether each one is usable.
 * Project rule: an implausible or stale value is flagged, never made up
 * or replaced with an estimate.
 */

export type Metric = "power" | "hr" | "cadence";

export type ReadingStatus = "ok" | "missing" | "stale" | "aberrant";

export interface Reading {
  status: ReadingStatus;
  /** Usable value, only when status === "ok". */
  value?: number;
  /** Last value received, even if rejected (to show in an error message). */
  lastRaw?: number;
  /** Age of the last reading, in milliseconds. */
  ageMs?: number;
  /** A game file is still updating normally, even when its last number is too old to display. */
  fileActive?: boolean;
}

/** Physiological bounds and the longest allowed time without a new reading. */
export const LIMITS: Record<Metric, { min: number; max: number; staleMs: number }> = {
  power: { min: 0, max: 2500, staleMs: 3000 },
  hr: { min: 30, max: 230, staleMs: 5000 },
  cadence: { min: 0, max: 200, staleMs: 4000 },
};

/** Whether a value is physically plausible for this metric. */
export function inRange(metric: Metric, value: number): boolean {
  const { min, max } = LIMITS[metric];
  return Number.isFinite(value) && value >= min && value <= max;
}

export class LiveReadings {
  private readonly last = new Map<Metric, { value: number; atMs: number; fileUntilMs?: number; staleMs: number }>();

  /** `staleMs`: how long the value can be used, when its source is slower than a sensor. */
  set(metric: Metric, value: number, nowMs: number, fileUntilMs?: number, staleMs = LIMITS[metric].staleMs): void {
    this.last.set(metric, { value, atMs: nowMs, fileUntilMs, staleMs });
  }

  /** Forgets a metric: it reads as missing until a new value arrives. */
  clear(metric: Metric): void {
    this.last.delete(metric);
  }

  get(metric: Metric, nowMs: number): Reading {
    const entry = this.last.get(metric);
    if (!entry) return { status: "missing" };
    const ageMs = nowMs - entry.atMs;
    if (!inRange(metric, entry.value)) {
      return { status: "aberrant", lastRaw: entry.value, ageMs };
    }
    const file = entry.fileUntilMs !== undefined && nowMs < entry.fileUntilMs ? { fileActive: true } : {};
    if (ageMs > entry.staleMs) return { status: "stale", lastRaw: entry.value, ageMs, ...file };
    return { status: "ok", value: entry.value, lastRaw: entry.value, ageMs, ...file };
  }

  snapshot(nowMs: number): Record<Metric, Reading> {
    return { power: this.get("power", nowMs), hr: this.get("hr", nowMs), cadence: this.get("cadence", nowMs) };
  }
}
