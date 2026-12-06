import type { Sample } from "../types";

/**
 * During a ride, Zwift writes an "inProgressActivity.fit" file to your Activities folder.
 * This module reads the in-game distance from it, with no third-party software or network.
 * The file is not rewritten every second: we measure how far behind it is and compensate.
 */

export interface GameProgress {
  /** In-game distance at the file's last record, in metres. */
  distanceM: number;
  /** Average in-game speed over the last 30 seconds, in km/h (used to compensate for file lag). */
  speedKmh: number;
  /** Average speed over the last 5 minutes, in km/h: steadier, used to estimate the time remaining. */
  trendSpeedKmh: number;
  /** Absolute time (ms) of the file's last record. */
  lastSampleMs: number;
  /** Absolute time (ms) the Zwift ride started (the file's first record): drives the clock. */
  rideStartMs?: number;
  /** True while Zwift logs no position and the distance moves on at the recent speed. */
  estimated?: boolean;
  /** Latest readings from the file (automatic fallback when no Bluetooth sensor is connected). */
  lastPowerW?: number;
  lastHr?: number;
  lastCadence?: number;
}

/** Speed smoothing windows (instantaneous speed is too noisy). */
const SPEED_WINDOW_S = 30;
const TREND_WINDOW_S = 300;

/** Average speed (km/h) over the last `windowS` seconds of a list of samples with distance. */
export function averageSpeed(withDistance: readonly Sample[], windowS: number): number {
  const last = withDistance[withDistance.length - 1];
  if (!last || last.distanceM === undefined) return 0;
  const from = withDistance.find((s) => s.t >= last.t - windowS) ?? last;
  const dt = last.t - from.t;
  const dd = last.distanceM - (from.distanceM ?? last.distanceM);
  return dt > 0 ? (dd / dt) * 3.6 : (last.speedKmh ?? 0);
}

export function progressFromSamples(startMs: number, samples: readonly Sample[]): GameProgress | undefined {
  const withDistance = samples.filter((s) => typeof s.distanceM === "number");
  const last = withDistance[withDistance.length - 1];
  if (!last || last.distanceM === undefined) return undefined;

  return {
    distanceM: last.distanceM,
    speedKmh: averageSpeed(withDistance, SPEED_WINDOW_S),
    trendSpeedKmh: averageSpeed(withDistance, TREND_WINDOW_S),
    lastSampleMs: startMs + last.t * 1000,
    rideStartMs: startMs,
    ...(typeof last.power === "number" && Number.isFinite(last.power) && { lastPowerW: Math.round(last.power) }),
    ...(typeof last.hr === "number" && Number.isFinite(last.hr) && { lastHr: Math.round(last.hr) }),
    ...(typeof last.cadence === "number" && Number.isFinite(last.cadence) && { lastCadence: Math.round(last.cadence) }),
  };
}

/** Beyond this lag, the file no longer tracks the race and is not used. */
export const MAX_FILE_LAG_S = 90;

export interface RemainingEstimate {
  /** Estimated remaining distance, in metres (never negative). */
  remainingM: number;
  /** How far the file lags behind now, in seconds. */
  lagS: number;
}

/**
 * Remaining distance to the finish.
 * - raceDistanceM: race distance entered at the start.
 * - startDistanceM: distance read from the file when the race started.
 * File lag is compensated using the recent average speed.
 * Returns undefined if the file lags too far behind to be reliable.
 */
export function estimateRemaining(
  raceDistanceM: number,
  startDistanceM: number,
  progress: GameProgress,
  nowMs: number,
): RemainingEstimate | undefined {
  if (!(raceDistanceM > 0)) throw new Error("Race distance must be positive.");
  const lagS = Math.max(0, (nowMs - progress.lastSampleMs) / 1000);
  if (lagS > MAX_FILE_LAG_S) return undefined;
  const covered = progress.distanceM - startDistanceM + (progress.speedKmh / 3.6) * lagS;
  return { remainingM: Math.max(0, raceDistanceM - covered), lagS };
}
