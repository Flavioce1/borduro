import type { GameApp } from "../game/running";
import type { TimedPower } from "./resume";
import type { Sample } from "../types";

/**
 * During a ride, Zwift writes an "inProgressActivity.fit" file to your Activities folder.
 * This module reads the in-game distance from it, with no third-party software or network.
 * The file is not rewritten every second: we measure how far behind it is and compensate.
 */

export interface GameProgress {
  /** In-game distance at the file's last record, in metres. */
  distanceM: number;
  /** Latest in-game speed in km/h, falling back to the last 30 seconds of distance. */
  speedKmh: number;
  /** Average speed over the last 5 minutes, in km/h: steadier, used to estimate the time remaining. */
  trendSpeedKmh: number;
  /** Absolute time (ms) of the file's last record. */
  lastSampleMs: number;
  /** Absolute time (ms) the Zwift ride started (the file's first record): drives the clock. */
  rideStartMs?: number;
  /** Absolute time (ms) the rider first moved: a wait in the start pen may be in the file too. */
  movingSinceMs?: number;
  /** True while Zwift logs no position and the distance moves on at the recent speed. */
  estimated?: boolean;
  /** Read on the game's screen: this is the very number it shows, not to be moved on while it is fresh. */
  screen?: boolean;
  /** The game whose screen it is. */
  game?: GameApp;
  /** Latest readings from the file (automatic fallback when no Bluetooth sensor is connected). */
  lastPowerW?: number;
  lastHr?: number;
  lastCadence?: number;
  /** Gradient of the last GRADE_DISTANCE_M ridden at the file's last record, in percent (the road behind, not ahead). */
  gradePct?: number;
  /**
   * Time (ms) of the file record the readings and the gradient come from. The file is written every ~40 s,
   * so they can be that old, while a live estimate is stamped with the current time.
   */
  fileSampleMs?: number;
  /** The game has saved this ride: it is over, and says nothing of the next one. */
  saved?: boolean;
  /** The rider did not end this ride: the game was closed or crashed in the middle of it. */
  cut?: boolean;
  /** New FIT records on a file write only. Distance ticks carry just the latest readings. */
  fileRecords?: TimedPower[];
}

/** Distance over which the gradient is measured: long enough to smooth the altitude steps of the file. */
export const GRADE_DISTANCE_M = 200;

/** Gradient (%) of the last GRADE_DISTANCE_M of a ride, from distance and altitude; undefined without altitude. */
export function recentGrade(withDistance: readonly Sample[]): number | undefined {
  const last = withDistance[withDistance.length - 1];
  if (last?.distanceM === undefined || last.altitudeM === undefined) return undefined;
  for (let i = withDistance.length - 2; i >= 0; i--) {
    const s = withDistance[i] as Sample;
    if (s.distanceM === undefined || s.altitudeM === undefined) return undefined;
    const run = last.distanceM - s.distanceM;
    if (run >= GRADE_DISTANCE_M) {
      const grade = ((last.altitudeM - s.altitudeM) / run) * 100;
      return Number.isFinite(grade) ? Math.round(grade * 10) / 10 : undefined;
    }
  }
  return undefined;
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
  return dt > 0 ? (dd / dt) * 3.6 : (validSpeed(last.speedKmh) ?? 0);
}

function validSpeed(speed: number | undefined): number | undefined {
  return speed !== undefined && Number.isFinite(speed) && speed >= 0 ? speed : undefined;
}

export function progressFromSamples(startMs: number, samples: readonly Sample[], afterMs = -Infinity): GameProgress | undefined {
  const withDistance = samples.filter((s) => typeof s.distanceM === "number");
  const last = withDistance[withDistance.length - 1];
  if (!last || last.distanceM === undefined) return undefined;
  const gradePct = recentGrade(withDistance);
  const moved = withDistance.findIndex((s) => (s.distanceM ?? 0) > 0);
  const movingSince = withDistance[Math.max(0, moved - 1)];

  return {
    distanceM: last.distanceM,
    speedKmh: validSpeed(last.speedKmh) ?? averageSpeed(withDistance, SPEED_WINDOW_S),
    trendSpeedKmh: averageSpeed(withDistance, TREND_WINDOW_S),
    lastSampleMs: startMs + last.t * 1000,
    rideStartMs: startMs,
    ...(moved >= 0 && movingSince && { movingSinceMs: startMs + movingSince.t * 1000 }),
    ...(typeof last.power === "number" && Number.isFinite(last.power) && { lastPowerW: Math.round(last.power) }),
    ...(typeof last.hr === "number" && Number.isFinite(last.hr) && { lastHr: Math.round(last.hr) }),
    ...(typeof last.cadence === "number" && Number.isFinite(last.cadence) && { lastCadence: Math.round(last.cadence) }),
    ...(gradePct !== undefined && { gradePct }),
    fileRecords: samples
      .filter(s => startMs + s.t * 1000 > afterMs)
      .map(s => ({ atMs: startMs + s.t * 1000, power: s.power, hr: s.hr })),
    fileSampleMs: startMs + last.t * 1000,
  };
}

/** Beyond this lag, the file no longer tracks the race and is not used. */
export const MAX_FILE_LAG_S = 90;

export interface FileReadings {
  powerW: number;
  hr?: number;
  cadence?: number;
}

/**
 * Power, heart rate and cadence read from the game file, as a last resort when no sensor sends them.
 * Their age is judged by the file record they come from, not by the time of a live estimate.
 */
export function fileReadings(p: GameProgress, nowMs: number): FileReadings | undefined {
  if (p.lastPowerW === undefined) return undefined;
  const ageS = (nowMs - (p.fileSampleMs ?? p.lastSampleMs)) / 1000;
  if (ageS >= MAX_FILE_LAG_S) return undefined;
  return {
    powerW: p.lastPowerW,
    ...(p.lastHr !== undefined && { hr: p.lastHr }),
    ...(p.lastCadence !== undefined && { cadence: p.lastCadence }),
  };
}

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
