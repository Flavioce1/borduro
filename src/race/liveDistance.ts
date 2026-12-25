import type { GameProgress } from "./gameProgress";
import type { PositionPoint } from "./zwiftOdometer";

/**
 * Live in-game distance and speed between two writes of Zwift's ride file.
 *
 * Inputs, both read from disk:
 * - the FIT file (exact distance every ~38 s, or ~10 min for the recovery copy), the anchor;
 * - Log.txt positions (every ~8 s, sometimes with gaps of several minutes).
 *
 * Three corrections over a plain sum of straight segments:
 * 1. Estimate the arc of each bend from changes of direction. Over long intervals between
 *    writes, use the file distance to correct the remaining bias.
 * 2. Speed over the latest segment (~8 s) to follow changes of pace.
 * 3. Dead reckoning: when Zwift stops logging positions, the distance keeps moving at the
 *    recent speed instead of disappearing, for up to MAX_DEAD_RECKONING_S.
 */

/** Above this speed between two positions, it is a jump (spawn, route change), not riding. */
const TELEPORT_MS = 30; // 108 km/h
/** Positions further apart than this are a gap: the chord is replaced by speed × time. */
const MAX_REGULAR_GAP_S = 20;
/** Window of the displayed speed. */
const SPEED_WINDOW_S = 8;
/** Window of the steadier speed used for the time remaining and to cross gaps. */
const TREND_WINDOW_S = 300;
/** Bounds of the bend correction (ratio of true to measured distance). */
const MIN_SCALE = 0.95;
// A winding stretch should not inflate the next straight by more than 5%.
const MAX_SCALE = 1.05;
/** Minimum measured path to trust a new scale. */
const MIN_SCALE_PATH_M = 1000;
/** Beyond this time without any position or file, the estimate is dropped. */
export const MAX_DEAD_RECKONING_S = 15 * 60;
/** Previous behavior, kept for the benchmark. */
const LEGACY_SPEED_WINDOW_S = 30;
const LEGACY_MAX_LAG_S = 90;

type Direction = Pick<PositionPoint, "x" | "y" | "z">;

/** On a circular bend with evenly sampled positions, the angle between chords is the arc angle. */
function arcScale(a: Direction, b: Direction): number {
  const cosine = a.x * b.x + a.y * b.y + a.z * b.z;
  const half = Math.acos(Math.max(-1, Math.min(1, cosine))) / 2;
  // A sudden turn need not be a smooth bend. Limit the distance added to a single chord.
  return half > 0 ? Math.min(1.3, half / Math.sin(half)) : 1;
}

/**
 * Path ridden over `seconds` without a position. Short lag: keep the current speed. Long gap: the steadier trend speed
 * is a safer bet, but only from there on, or the distance would jump when the lag gets long.
 */
function crossing(speed: number, trendSpeed: number, seconds: number): number {
  return speed * Math.min(seconds, MAX_REGULAR_GAP_S) + trendSpeed * Math.max(0, seconds - MAX_REGULAR_GAP_S);
}

interface OdoPoint {
  atMs: number;
  /** Cumulative path since the first position, in meters, before scaling. */
  odoM: number;
}

export class LiveDistance {
  private readonly legacy: boolean;
  private readonly points: OdoPoint[] = [];
  private direction: Direction | undefined;
  private previousPosition: PositionPoint | undefined;
  private fit: GameProgress | undefined;
  private pendingScale: { from: GameProgress; to: GameProgress } | undefined;
  private scale = 1;

  /** `legacy` reproduces the previous estimator (for the benchmark only). */
  constructor(options: { legacy?: boolean } = {}) {
    this.legacy = options.legacy === true;
  }

  get bendScale(): number {
    return this.scale;
  }

  onPosition(p: PositionPoint): void {
    const previous = this.previousPosition;
    if (previous && p.atMs <= previous.atMs) return; // same second or clock going backwards
    let odoM = this.points.at(-1)?.odoM ?? 0;
    if (previous) {
      const dtS = (p.atMs - previous.atMs) / 1000;
      const x = p.x - previous.x;
      const y = p.y - previous.y;
      const z = p.z - previous.z;
      const cm = Math.hypot(x, y, z);
      const chordM = cm / 100;
      const prior = this.direction;
      this.direction = undefined;
      if (chordM / dtS <= TELEPORT_MS) {
        if (dtS > MAX_REGULAR_GAP_S) {
          odoM += Math.max(chordM, this.rawSpeedMs(LEGACY_SPEED_WINDOW_S) * dtS);
        } else if (cm > 0) {
          this.direction = { x: x / cm, y: y / cm, z: z / cm };
          odoM += chordM * (prior && !this.legacy ? arcScale(prior, this.direction) : 1);
        }
      }
    }
    this.points.push({ atMs: p.atMs, odoM });
    this.previousPosition = p;
    this.updateScale();
  }

  onFit(fit: GameProgress): void {
    if (this.fit && fit.lastSampleMs <= this.fit.lastSampleMs) return;
    if (this.fit) this.pendingScale = { from: this.fit, to: fit };
    this.fit = fit;
    this.updateScale();
  }

  /**
   * The file is written as it happens, so the positions covering its last record arrive a few
   * seconds later: the bend correction is computed as soon as they do.
   */
  private updateScale(): void {
    const pending = this.pendingScale;
    if (this.legacy || !pending) return;
    const a = this.odoAt(pending.from.lastSampleMs);
    const b = this.odoAt(pending.to.lastSampleMs);
    if (b === undefined) return; // not covered yet
    this.pendingScale = undefined;
    const measured = a === undefined ? 0 : b - a;
    const actual = pending.to.distanceM - pending.from.distanceM;
    if (measured >= MIN_SCALE_PATH_M && actual > 0) {
      this.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, actual / measured));
    }
  }

  /** Distance and speed at the last file record or position: where the game last wrote the rider. */
  lastWritten(): GameProgress | undefined {
    return this.fit && this.estimate(Math.max(this.fit.lastSampleMs, this.points.at(-1)?.atMs ?? 0));
  }

  /** Distance and speed at `nowMs`, or undefined when there is nothing recent enough to rely on. */
  estimate(nowMs: number): GameProgress | undefined {
    const fit = this.fit;
    if (!fit) return undefined;
    const last = this.points.at(-1);
    const atFit = this.odoAt(fit.lastSampleMs);
    const k = this.legacy ? 1 : this.scale;

    let distanceM = fit.distanceM;
    let sinceMs = fit.lastSampleMs;
    let speedKmh = fit.speedKmh;
    let trendSpeedKmh = fit.trendSpeedKmh;
    if (last && atFit !== undefined && last.atMs > fit.lastSampleMs) {
      distanceM += k * (last.odoM - atFit);
      sinceMs = last.atMs;
      const window = this.legacy ? LEGACY_SPEED_WINDOW_S : SPEED_WINDOW_S;
      speedKmh = k * this.rawSpeedMs(window) * 3.6;
      trendSpeedKmh = k * this.rawSpeedMs(TREND_WINDOW_S) * 3.6;
    }

    const lagS = Math.max(0, (nowMs - sinceMs) / 1000);
    if (lagS > (this.legacy ? LEGACY_MAX_LAG_S : MAX_DEAD_RECKONING_S)) return undefined;
    const estimated = lagS > MAX_REGULAR_GAP_S;
    distanceM += crossing(speedKmh / 3.6, this.legacy ? speedKmh / 3.6 : trendSpeedKmh / 3.6, lagS);
    return {
      distanceM,
      speedKmh: estimated && !this.legacy ? trendSpeedKmh : speedKmh,
      trendSpeedKmh,
      lastSampleMs: nowMs,
      ...(fit.rideStartMs !== undefined && { rideStartMs: fit.rideStartMs }),
      ...(fit.movingSinceMs !== undefined && { movingSinceMs: fit.movingSinceMs }),
      // The readings and the gradient are only in the file: they keep the time of its record so their age can be judged.
      ...(fit.lastPowerW !== undefined && { lastPowerW: fit.lastPowerW }),
      ...(fit.lastHr !== undefined && { lastHr: fit.lastHr }),
      ...(fit.lastCadence !== undefined && { lastCadence: fit.lastCadence }),
      ...(fit.gradePct !== undefined && { gradePct: fit.gradePct }),
      fileSampleMs: fit.fileSampleMs ?? fit.lastSampleMs,
      estimated,
    };
  }

  /** Raw path (before scaling) at `atMs`, linearly interpolated; undefined outside the covered period. */
  private odoAt(atMs: number): number | undefined {
    const first = this.points[0];
    const last = this.points.at(-1);
    if (!first || !last || atMs < first.atMs || atMs > last.atMs) return undefined;
    const i = this.points.findIndex((p) => p.atMs >= atMs);
    if (i <= 0) return first.odoM;
    const a = this.points[i - 1] as OdoPoint;
    const b = this.points[i] as OdoPoint;
    return a.odoM + ((b.odoM - a.odoM) * (atMs - a.atMs)) / (b.atMs - a.atMs);
  }

  /** Raw speed (m/s, before scaling) over the last `windowS` seconds of positions. */
  private rawSpeedMs(windowS: number): number {
    const last = this.points.at(-1);
    if (!last) return 0;
    const start = last.atMs - windowS * 1000;
    // Earliest point inside the window, or the one just before the last if the window holds no segment.
    let from = this.points.find((p) => p.atMs >= start) ?? last;
    if (from === last) from = this.points.at(-2) ?? last;
    const dtS = (last.atMs - from.atMs) / 1000;
    return dtS > 0 ? (last.odoM - from.odoM) / dtS : 0;
  }
}
