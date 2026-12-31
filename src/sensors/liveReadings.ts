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
  /** Last value received, even if rejected (to show in an error message): as sent when "aberrant", else as usable. */
  lastRaw?: number;
  /** Age of the last reading, in milliseconds. */
  ageMs?: number;
  /** A game file is still updating normally, even when its last number is too old to display. */
  fileActive?: boolean;
  /** Read on the game's screen: once stale, it is the game that is no longer read, not a sensor that is lost. */
  onScreen?: boolean;
}

/**
 * Lowest power accepted (W). Some power meters send small negative values when the rider stops pedalling: down to this
 * value they count as 0 W. Below it, the value is implausible.
 */
export const NEGATIVE_POWER_TOLERANCE_W = -50;

/** Physiological bounds and the longest allowed time without a new reading. */
export const LIMITS: Record<Metric, { min: number; max: number; staleMs: number }> = {
  power: { min: NEGATIVE_POWER_TOLERANCE_W, max: 2500, staleMs: 3000 },
  hr: { min: 30, max: 230, staleMs: 5000 },
  cadence: { min: 0, max: 200, staleMs: 4000 },
};

/** A picture of the game can take seconds to read, or not be read at all: a number read there is used for longer. */
export const SCREEN_STALE_MS = 5000;

/** Whether a raw value is within the limits of this metric (see usableValue for the value to use). */
export function inRange(metric: Metric, value: number): boolean {
  const { min, max } = LIMITS[metric];
  return Number.isFinite(value) && value >= min && value <= max;
}

/** The value to use for a raw reading: undefined when it is implausible, 0 W for a slightly negative power. */
export function usableValue(metric: Metric, raw: number): number | undefined {
  if (!inRange(metric, raw)) return undefined;
  return metric === "power" ? Math.max(0, raw) : raw;
}

export class LiveReadings {
  private readonly last = new Map<Metric, { value: number; atMs: number; fileUntilMs?: number; onScreen?: true }>();

  set(metric: Metric, value: number, nowMs: number, fileUntilMs?: number): void {
    this.last.set(metric, { value, atMs: nowMs, fileUntilMs });
  }

  /** A number read on the game's screen, in a picture taken at `atMs`. */
  setOnScreen(metric: Metric, value: number, atMs: number): void {
    this.last.set(metric, { value, atMs, onScreen: true });
  }

  /** The game is read, and no longer has this sensor: it is the sensor that is lost. */
  lostInGame(metric: Metric): void {
    delete this.last.get(metric)?.onScreen;
  }

  /** Forgets a metric: it reads as missing until a new value arrives. */
  clear(metric: Metric): void {
    this.last.delete(metric);
  }

  /** Forgets what was read on a game's screen. */
  clearOnScreen(): void {
    for (const [metric, entry] of this.last) if (entry.onScreen) this.last.delete(metric);
  }

  get(metric: Metric, nowMs: number): Reading {
    const entry = this.last.get(metric);
    if (!entry) return { status: "missing" };
    const ageMs = nowMs - entry.atMs;
    const value = usableValue(metric, entry.value);
    if (value === undefined) return { status: "aberrant", lastRaw: entry.value, ageMs };
    const source = {
      ...(entry.fileUntilMs !== undefined && nowMs < entry.fileUntilMs && { fileActive: true }),
      ...(entry.onScreen && { onScreen: true }),
    };
    if (ageMs > (entry.onScreen ? SCREEN_STALE_MS : LIMITS[metric].staleMs)) return { status: "stale", lastRaw: value, ageMs, ...source };
    return { status: "ok", value, lastRaw: value, ageMs, ...source };
  }

  snapshot(nowMs: number): Record<Metric, Reading> {
    return { power: this.get("power", nowMs), hr: this.get("hr", nowMs), cadence: this.get("cadence", nowMs) };
  }
}
