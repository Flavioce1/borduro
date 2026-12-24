import type { Sample } from "../types";

/**
 * Estimated speed and distance from power, for games that do not share their own (sensors-only layer).
 *
 * The standard road-cycling model (Martin et al., 1998, "Validation of a mathematical model for road
 * cycling power", J. Appl. Biomech.), without wind, wheel inertia, bearing friction and spoke drag (the last two are
 * about 2 % of the power):
 *
 *   P × η = v × ( m g (Crr cos θ + sin θ) + ½ ρ CdA v² ) + m v dv/dt
 *
 * with m the rider and bike mass, θ the road angle, ρ the air density. Speed is integrated on kinetic
 * energy, which stays stable from a standstill (no division by a zero speed).
 *
 * This is an estimate: the game has its own physics (draft, bike choice, rider height) that the model does
 * not see. `fitResistance` fits CdA and Crr to a game's real speed (on Zwift, where the exact speed is
 * known) to bring the model closer.
 */

export interface RideParams {
  /** Rider weight, from the rider's settings. Required: never guessed. */
  riderKg: number;
  bikeKg: number;
  /** Drag area, m². */
  cda: number;
  /** Coefficient of rolling resistance. */
  crr: number;
  /** Air density, kg/m³. */
  airDensity: number;
  /** Share of the measured power that reaches the wheel. */
  drivetrainEfficiency: number;
}

/** Defaults: a road bike, rider on the hoods, sea level at 15 °C, a clean chain (about 97.6 %, Martin et al., 1998). */
export const DEFAULT_RIDE_PARAMS: Omit<RideParams, "riderKg"> = {
  bikeKg: 8,
  cda: 0.32,
  crr: 0.004,
  airDensity: 1.225,
  drivetrainEfficiency: 0.976,
};

export const G = 9.81;
/** Integration step: short enough for sharp power changes, cheap enough for every sample. */
const MAX_STEP_S = 0.25;

const massKg = (p: RideParams) => p.riderKg + p.bikeKg;
const angle = (gradePercent: number) => Math.atan(gradePercent / 100);

/** Force resisting the bike at `speedMs` (N): gravity along the slope, rolling resistance, air drag. */
export function resistanceN(speedMs: number, gradePercent: number, p: RideParams): number {
  const theta = angle(gradePercent);
  const m = massKg(p);
  return m * G * (p.crr * Math.cos(theta) + Math.sin(theta)) + 0.5 * p.airDensity * p.cda * speedMs * Math.abs(speedMs);
}

/** Speed (m/s) at which `powerW` balances the resistance on a steady grade; 0 when it cannot move forward. */
export function steadySpeedMs(powerW: number, gradePercent: number, p: RideParams): number {
  const wheelW = Math.max(0, powerW) * p.drivetrainEfficiency;
  const net = (v: number) => wheelW - resistanceN(v, gradePercent, p) * v;
  let lo = 0;
  let hi = 40;
  if (net(hi) > 0) return hi;
  // net is positive below the steady speed (on a descent, even without pedaling) and negative above it.
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (net(mid) > 0) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Integrates speed and distance over time from power and grade. */
export class VirtualRide {
  speedMs = 0;
  distanceM = 0;

  constructor(public params: RideParams) {}

  /** Advances by `dtS` seconds at a constant power and grade. */
  step(powerW: number, gradePercent: number, dtS: number): void {
    if (!(dtS > 0)) return;
    const p = this.params;
    const m = massKg(p);
    const wheelW = Math.max(0, powerW) * p.drivetrainEfficiency;
    let left = dtS;
    while (left > 1e-9) {
      const h = Math.min(MAX_STEP_S, left);
      const v0 = this.speedMs;
      const energy = 0.5 * m * v0 * v0 + (wheelW - resistanceN(v0, gradePercent, p) * v0) * h;
      // A climb too steep for the power stops the bike; it never rolls backwards.
      const v1 = energy > 0 ? Math.sqrt((2 * energy) / m) : 0;
      // From a standstill on a descent, gravity alone gets the bike rolling.
      const kick = v0 === 0 && v1 === 0 && resistanceN(0, gradePercent, p) < 0 ? (-resistanceN(0, gradePercent, p) / m) * h : 0;
      this.speedMs = Math.max(v1, kick);
      this.distanceM += ((v0 + this.speedMs) / 2) * h;
      left -= h;
    }
  }
}

/** One second of a ride with the game's own speed, for calibration and evaluation. */
export interface CalibrationPoint {
  /** Seconds since the start. */
  t: number;
  powerW: number;
  /** The game's speed, m/s. */
  speedMs: number;
  /** The game's distance, metres. */
  distanceM: number;
  gradePercent: number;
}

/**
 * Turns the samples of a game ride file (power, speed, distance, altitude) into calibration points.
 * The grade comes from the altitude over about ±3 s of riding; samples without altitude are skipped.
 */
export function calibrationPoints(samples: readonly Sample[]): CalibrationPoint[] {
  const usable = samples.filter(
    (s): s is Sample & { speedKmh: number; distanceM: number; altitudeM: number } =>
      typeof s.speedKmh === "number" && typeof s.distanceM === "number" && typeof s.altitudeM === "number",
  );
  const out: CalibrationPoint[] = [];
  let grade = 0;
  for (let i = 0; i < usable.length; i++) {
    const s = usable[i] as (typeof usable)[number];
    const a = usable[Math.max(0, i - 3)] as (typeof usable)[number];
    const b = usable[Math.min(usable.length - 1, i + 3)] as (typeof usable)[number];
    const run = b.distanceM - a.distanceM;
    // Stopped or barely moving: keep the previous grade rather than divide by almost nothing.
    if (run > 5) grade = ((b.altitudeM - a.altitudeM) / run) * 100;
    out.push({ t: s.t, powerW: s.power, speedMs: s.speedKmh / 3.6, distanceM: s.distanceM, gradePercent: grade });
  }
  return out;
}

export interface ResistanceFit {
  cda: number;
  crr: number;
  /** Seconds of riding used for the fit. */
  pointsUsed: number;
  /** True when CdA and Crr could not be told apart and only CdA was fitted (Crr kept). */
  cdaOnly: boolean;
}

/** Plausible bounds for a bike: outside them, the fit is rejected rather than used. */
export const FIT_BOUNDS = { cda: { min: 0.1, max: 0.8 }, crr: { min: 0.001, max: 0.02 } };
const MIN_FIT_POINTS = 120;

/**
 * Calibration hook: least-squares fit of CdA and Crr so the model matches a game's speed.
 * For each second, the force balance is linear in the two unknowns:
 *   P η / v − m dv/dt − m g sin θ = Crr × m g cos θ + CdA × ½ ρ v²
 * Seconds at low speed, without power or with hard accelerations are left out. The game's draft is
 * absorbed into the fitted CdA, so a fit from races in a group gives a lower CdA than a solo ride.
 * Returns undefined when there are too few usable seconds or the fit is implausible.
 */
export function fitResistance(points: readonly CalibrationPoint[], base: RideParams): ResistanceFit | undefined {
  const m = massKg(base);
  const rows: { x1: number; x2: number; y: number }[] = [];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1] as CalibrationPoint;
    const cur = points[i] as CalibrationPoint;
    const next = points[i + 1] as CalibrationPoint;
    const dt = next.t - prev.t;
    if (dt <= 0 || dt > 4 || cur.speedMs < 4 || cur.powerW < 30) continue;
    const accel = (next.speedMs - prev.speedMs) / dt;
    if (Math.abs(accel) > 0.5) continue;
    const theta = angle(cur.gradePercent);
    const y = (cur.powerW * base.drivetrainEfficiency) / cur.speedMs - m * accel - m * G * Math.sin(theta);
    rows.push({ x1: m * G * Math.cos(theta), x2: 0.5 * base.airDensity * cur.speedMs ** 2, y });
  }
  if (rows.length < MIN_FIT_POINTS) return undefined;
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((acc, r) => acc + f(r), 0);
  const s11 = sum((r) => r.x1 * r.x1);
  const s12 = sum((r) => r.x1 * r.x2);
  const s22 = sum((r) => r.x2 * r.x2);
  const s1y = sum((r) => r.x1 * r.y);
  const s2y = sum((r) => r.x2 * r.y);
  const det = s11 * s22 - s12 * s12;
  const inBounds = (cda: number, crr: number) =>
    cda >= FIT_BOUNDS.cda.min && cda <= FIT_BOUNDS.cda.max && crr >= FIT_BOUNDS.crr.min && crr <= FIT_BOUNDS.crr.max;
  if (Math.abs(det) > 1e-9 * s11 * s22) {
    const crr = (s1y * s22 - s2y * s12) / det;
    const cda = (s11 * s2y - s12 * s1y) / det;
    if (inBounds(cda, crr)) return { cda, crr, pointsUsed: rows.length, cdaOnly: false };
  }
  // Flat, steady riding cannot separate the two: keep Crr and fit CdA alone.
  const cda = (s2y - base.crr * s12) / s22;
  return inBounds(cda, base.crr) ? { cda, crr: base.crr, pointsUsed: rows.length, cdaOnly: true } : undefined;
}

export interface ModelError {
  /** Mean absolute speed error, km/h. */
  speedMaeKmh: number;
  /** Distance error at the end, as a share of the game's distance (0.02 = 2 %). */
  distanceError: number;
  /** Seconds compared. */
  seconds: number;
}

/** Replays power and grade through the model and compares speed and distance with the game's. */
export function evaluateModel(points: readonly CalibrationPoint[], params: RideParams): ModelError | undefined {
  const first = points[0];
  if (!first || points.length < 2) return undefined;
  const ride = new VirtualRide(params);
  ride.speedMs = first.speedMs;
  let absErr = 0;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1] as CalibrationPoint;
    const cur = points[i] as CalibrationPoint;
    ride.step(prev.powerW, prev.gradePercent, cur.t - prev.t);
    absErr += Math.abs(ride.speedMs - cur.speedMs);
  }
  const last = points[points.length - 1] as CalibrationPoint;
  const gameDistance = last.distanceM - first.distanceM;
  return {
    speedMaeKmh: (absErr / (points.length - 1)) * 3.6,
    distanceError: gameDistance > 0 ? (ride.distanceM - gameDistance) / gameDistance : NaN,
    seconds: last.t - first.t,
  };
}
