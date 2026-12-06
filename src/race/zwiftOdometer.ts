import type { GameProgress } from "./gameProgress";

/**
 * Live odometer built from Documents/Zwift/Logs/Log.txt.
 *
 * Zwift only writes its ride file (inProgressActivity.fit) about every 10 minutes,
 * but roughly every 8 seconds it logs a line to Log.txt,
 * "[HH:MM:SS] FPS <frames/s>, <x>, <y>, <z>", with the rider's position in centimeters.
 * Summing the segments between positions tracks the FIT file distance to within 1-3%
 * (measured on 6 December 2026). It fills the gaps between file writes; the file remains the reference.
 */

export interface PositionPoint {
  /** Absolute time of the line (ms). */
  atMs: number;
  /** Position in the game world, in centimeters. */
  x: number;
  y: number;
  z: number;
}

const FPS_LINE = /^\[(\d{2}):(\d{2}):(\d{2})\] FPS [\d.]+, (-?\d+), (-?\d+), (-?\d+)/gm;
const DAY_MS = 86_400_000;

/**
 * Reads positions from the log. Lines carry only the time of day: they are dated on the day of `nowMs`,
 * and a time in the future belongs to the previous day (ride started before midnight).
 */
export function parseLogPositions(content: string, nowMs: number): PositionPoint[] {
  const today = new Date(nowMs);
  today.setHours(0, 0, 0, 0);
  const points: PositionPoint[] = [];
  for (const m of content.matchAll(FPS_LINE)) {
    let atMs = today.getTime() + ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000;
    if (atMs > nowMs + 60_000) atMs -= DAY_MS;
    points.push({ atMs, x: Number(m[4]), y: Number(m[5]), z: Number(m[6]) });
  }
  return points;
}

/** Above this speed between two positions, it is a jump (spawning into the world, route change). */
const TELEPORT_MS = 30; // 108 km/h
/** For lines further apart than this, the chord cuts corners: we top up using the previous speed. */
const MAX_REGULAR_GAP_S = 20;
const SPEED_WINDOW_S = 30;
const TREND_WINDOW_S = 300;

interface OdoPoint {
  atMs: number;
  /** Cumulative distance since the first position, in metres. */
  odoM: number;
}

export class Odometer {
  private readonly points: OdoPoint[] = [];

  constructor(positions: readonly PositionPoint[]) {
    let previous: PositionPoint | undefined;
    let odoM = 0;
    for (const p of positions) {
      if (previous && p.atMs > previous.atMs) {
        const dtS = (p.atMs - previous.atMs) / 1000;
        const chordM = Math.hypot(p.x - previous.x, p.y - previous.y, p.z - previous.z) / 100;
        if (chordM / dtS <= TELEPORT_MS) {
          odoM += dtS > MAX_REGULAR_GAP_S ? Math.max(chordM, (this.speedKmh(SPEED_WINDOW_S) / 3.6) * dtS) : chordM;
        }
      } else if (previous) {
        continue; // same second or clock going backwards: keep the first line
      }
      this.points.push({ atMs: p.atMs, odoM });
      previous = p;
    }
  }

  get last(): OdoPoint | undefined {
    return this.points[this.points.length - 1];
  }

  /** Cumulative distance at `atMs` (linear interpolation), undefined outside the covered period. */
  distanceAt(atMs: number): number | undefined {
    const first = this.points[0];
    const last = this.last;
    if (!first || !last || atMs < first.atMs || atMs > last.atMs) return undefined;
    let i = this.points.findIndex((p) => p.atMs >= atMs);
    if (i <= 0) return (this.points[0] as OdoPoint).odoM;
    const a = this.points[i - 1] as OdoPoint;
    const b = this.points[i] as OdoPoint;
    return a.odoM + ((b.odoM - a.odoM) * (atMs - a.atMs)) / (b.atMs - a.atMs);
  }

  /** Average speed (km/h) over the last `windowS` seconds covered. */
  speedKmh(windowS: number): number {
    const last = this.last;
    if (!last) return 0;
    const from = this.points.find((p) => p.atMs >= last.atMs - windowS * 1000) ?? last;
    const dtS = (last.atMs - from.atMs) / 1000;
    return dtS > 0 ? ((last.odoM - from.odoM) / dtS) * 3.6 : 0;
  }
}

/**
 * Live in-game distance: the last exact value from the FIT file, plus the distance covered
 * since then according to the log positions. undefined if the log does not cover the file's timestamp.
 * The file's power, heart rate and cadence readings are not carried over: they are as old as the file.
 */
export function fuseProgress(fit: GameProgress, odometer: Odometer): GameProgress | undefined {
  const last = odometer.last;
  const atFit = odometer.distanceAt(fit.lastSampleMs);
  if (!last || atFit === undefined || last.atMs <= fit.lastSampleMs) return undefined;
  return {
    distanceM: fit.distanceM + (last.odoM - atFit),
    speedKmh: odometer.speedKmh(SPEED_WINDOW_S),
    trendSpeedKmh: odometer.speedKmh(TREND_WINDOW_S),
    lastSampleMs: last.atMs,
    ...(fit.rideStartMs !== undefined && { rideStartMs: fit.rideStartMs }),
  };
}
