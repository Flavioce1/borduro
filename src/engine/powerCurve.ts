import type { Sample } from "../types";

/** Power read from Strava at or above this is implausible (glitch spike). FIT files follow the sensors' limits (usableValue). */
export const MAX_POWER_W = 3000;

/**
 * Resamples timestamped samples to one power value per second (regular 1 s grid).
 * Seconds without a sample (pauses, dropouts) count as 0 W. This is the conservative choice:
 * a pause in the middle of an effort lowers its average instead of inflating it.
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
 * Mean maximal power over a `windowS`-second window.
 * Returns undefined if the activity is shorter than the window.
 */
export function bestAverage(powerPerSecond: readonly number[], windowS: number): number | undefined {
  if (!Number.isInteger(windowS) || windowS <= 0) {
    throw new Error("The window must be a positive whole number of seconds.");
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

/** Power curve: mean maximal power for each requested duration (only those the data covers). */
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

/** Merges several curves, keeping the best value for each duration. */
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
