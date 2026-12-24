import { powerCurve, toPerSecondPower, type PowerCurvePoint } from "../engine/powerCurve";
import type { Sample } from "../types";

/**
 * What the coach keeps from one past ride: totals and a few aggregates, never the series itself.
 * Computed once per FIT file (then cached) or from a Strava summary.
 */
export interface RideStats {
  /** Real start time (Unix epoch ms). */
  startMs: number;
  /** Seconds with a power sample (pauses are left out). */
  durationS: number;
  distanceKm?: number;
  /** Mechanical work, in kilojoules. */
  workKJ?: number;
  avgPowerW?: number;
  /**
   * Normalized power: fourth-power mean of the 30-second rolling average (Coggan). It weighs surges more than the
   * average does, so it is the power used for the training load. Only for rides of 5 minutes or more.
   */
  npW?: number;
  avgHr?: number;
  /** Highest 10-second average heart rate: single-beat spikes from a chest strap do not count. */
  maxHr?: number;
  /**
   * Heart rate by power band: [band (W), minutes, mean heart rate]. Built from steady 1-minute blocks only
   * (the block before is within 10 % in power), because heart rate lags a change of power by a minute or so.
   */
  hrBands?: [number, number, number][];
  /** Best efforts (5 s, 1, 5 and 20 min). */
  curve: PowerCurvePoint[];
}

const HR_MIN = 30;
const HR_MAX = 230;
const BLOCK_S = 60;
/** A block counts when at least 90 % of its seconds have a reading. */
const BLOCK_COVERAGE = 0.9;

const round1 = (v: number) => Math.round(v * 10) / 10;

/** Heart rate per second (undefined where there is none or the value is implausible). */
function perSecondHr(samples: readonly Sample[], length: number): (number | undefined)[] {
  const out = new Array<number | undefined>(length).fill(undefined);
  for (const s of samples) {
    const i = Math.floor(s.t);
    if (i >= 0 && i < length && s.hr !== undefined && s.hr >= HR_MIN && s.hr <= HR_MAX) out[i] = s.hr;
  }
  return out;
}

/** Normalized power of a per-second power series; undefined under 5 minutes. */
export function normalizedPower(powerPerSecond: readonly number[]): number | undefined {
  const n = powerPerSecond.length;
  if (n < 300) return undefined;
  let sum = 0;
  let fourth = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    sum += powerPerSecond[i] as number;
    if (i >= 30) sum -= powerPerSecond[i - 30] as number;
    if (i >= 29) {
      fourth += (sum / 30) ** 4;
      count += 1;
    }
  }
  return count > 0 ? (fourth / count) ** 0.25 : undefined;
}

/** Highest average over `windowS` consecutive seconds that all have a value. */
function bestFullWindow(values: readonly (number | undefined)[], windowS: number): number | undefined {
  let best: number | undefined;
  let sum = 0;
  let run = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === undefined) {
      sum = 0;
      run = 0;
      continue;
    }
    sum += v;
    run += 1;
    if (run > windowS) sum -= values[i - windowS] as number;
    if (run >= windowS) best = Math.max(best ?? 0, sum / windowS);
  }
  return best;
}

function heartRateBands(power: readonly number[], hr: readonly (number | undefined)[], seen: readonly boolean[]): [number, number, number][] {
  const bands = new Map<number, { minutes: number; hrSum: number }>();
  let previousPower: number | undefined;
  for (let start = 0; start + BLOCK_S <= power.length; start += BLOCK_S) {
    let pSum = 0;
    let pCount = 0;
    let hSum = 0;
    let hCount = 0;
    for (let i = start; i < start + BLOCK_S; i++) {
      if (seen[i]) {
        pSum += power[i] as number;
        pCount += 1;
      }
      const h = hr[i];
      if (h !== undefined) {
        hSum += h;
        hCount += 1;
      }
    }
    const valid = pCount >= BLOCK_COVERAGE * BLOCK_S;
    const blockPower = valid ? pSum / pCount : undefined;
    if (
      blockPower !== undefined &&
      blockPower >= 50 &&
      hCount >= BLOCK_COVERAGE * BLOCK_S &&
      previousPower !== undefined &&
      Math.abs(blockPower - previousPower) <= 0.1 * Math.max(blockPower, previousPower)
    ) {
      const band = Math.round(blockPower / 10) * 10;
      const entry = bands.get(band) ?? { minutes: 0, hrSum: 0 };
      entry.minutes += 1;
      entry.hrSum += hSum / hCount;
      bands.set(band, entry);
    }
    previousPower = blockPower;
  }
  return [...bands.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([band, { minutes, hrSum }]) => [band, minutes, round1(hrSum / minutes)]);
}

/** Aggregates of one ride, from its samples (FIT file). */
export function rideStatsFromSamples(samples: readonly Sample[], startMs: number): RideStats | undefined {
  if (samples.length === 0) return undefined;
  const power = toPerSecondPower(samples);
  const seen = new Array<boolean>(power.length).fill(false);
  for (const s of samples) {
    const i = Math.floor(s.t);
    if (i >= 0 && i < seen.length) seen[i] = true;
  }
  const durationS = seen.filter(Boolean).length;
  if (durationS === 0) return undefined;
  const hr = perSecondHr(samples, power.length);

  const workJ = power.reduce((sum, p) => sum + p, 0);
  const hrValues = hr.filter((h): h is number => h !== undefined);
  const lastDistance = [...samples].reverse().find((s) => s.distanceM !== undefined)?.distanceM;
  const firstDistance = samples.find((s) => s.distanceM !== undefined)?.distanceM;
  // Over the time ridden, like the duration it goes with in the training load: a coffee stop is not an easy hour.
  const npW = normalizedPower(power.filter((_, i) => seen[i]));
  const maxHr = bestFullWindow(hr, 10);
  const hrBands = hrValues.length > 0 ? heartRateBands(power, hr, seen) : [];

  return {
    startMs,
    durationS,
    ...(lastDistance !== undefined && firstDistance !== undefined && { distanceKm: round1((lastDistance - firstDistance) / 1000) }),
    workKJ: Math.round(workJ / 1000),
    avgPowerW: Math.round(workJ / durationS),
    ...(npW !== undefined && { npW: Math.round(npW) }),
    ...(hrValues.length > 0 && { avgHr: Math.round(hrValues.reduce((a, b) => a + b, 0) / hrValues.length) }),
    ...(maxHr !== undefined && { maxHr: Math.round(maxHr) }),
    ...(hrBands.length > 0 && { hrBands }),
    curve: powerCurve(power),
  };
}
