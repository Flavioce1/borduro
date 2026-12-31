import type { CriticalPowerModel } from "../engine/criticalPower";
import { WBalanceTracker } from "../engine/wBalance";
import { inRange } from "../sensors/liveReadings";
import { TraceRecorder } from "./trace";

/**
 * Tracks a live race: W′ balance, power averages, data gaps.
 * Each power sample covers the time elapsed since the previous one.
 * After more than MAX_STEP_S without a sample, we do not guess what happened:
 * the gap is counted separately and W′ balance is left unchanged over it.
 */
export const MAX_STEP_S = 3;
/**
 * The same limit for a power read on a game's screen: when a picture cannot be read, or takes seconds to read, two
 * readings are often 3 to 6 s apart. Left out, that time freezes the reserve in the middle of an effort; counted at the
 * mean of both readings, it is far closer to the truth (see docs/GAMES.md).
 */
export const MAX_SCREEN_STEP_S = 10;

interface Point {
  t: number;
  power: number;
  dt: number;
  /** W′ balance after this sample, in joules. */
  balanceJ: number;
}

interface HrPoint {
  t: number;
  hr: number;
}

/**
 * What a session needs to carry on after a restart: the reserve and the totals behind the summary. The power and
 * heart-rate history (10 minutes) is not kept: the averages start again from the samples that follow.
 */
export interface SessionSnapshot {
  balanceJ: number;
  minBalanceJ: number;
  /** Energy and time ridden with power, behind the average power. */
  totalJ: number;
  ridingS: number;
  gapS: number;
  /** From the first to the last power sample. */
  durationS: number;
  /** Time of the last power sample, on the session's clock (seconds); absent before any sample. */
  lastT?: number;
  /** Minutes 5–10 of the ride, for the heart-rate drift; absent when not known yet. */
  baseline?: { power: number; hr: number };
  /** The baseline was already looked for (and may be missing): it is not looked for again. */
  baselineTried?: boolean;
}

/** Heart-rate drift compares the last 5 minutes with minutes 5 to 10 of the ride (after the warm-up). */
const DRIFT_WINDOW_S = 300;
const DRIFT_BASELINE_FROM_S = 300;
/**
 * How heart rate follows power without any drift. It is a line that does not start at zero (0.37 bpm per watt from
 * 80 bpm in Dunst et al. 2024): 20 % less power lowers it by about 10 %, not 20 %. Dividing heart rate by power would
 * read that as a 10 % drift. Around a race effort the line is close to the square root of the power, within 2 points
 * for power within 20 %. See docs/PHYSIOLOGY.md.
 */
const HR_POWER_EXPONENT = 0.5;
/** Longest gap between two heart-rate readings inside an averaging window. */
const MAX_HR_GAP_S = 10;
/** Minutes 5 to 10 are read once, for the whole ride: a sensor may miss up to one of those five minutes. */
const BASELINE_MISSING_S = 0.2 * DRIFT_WINDOW_S;

export class RaceSession {
  /** The whole ride in coarse steps, for the race review; its clock starts at the first power sample (see startT). */
  readonly trace = new TraceRecorder();
  private readonly tracker: WBalanceTracker;
  private readonly points: Point[] = [];
  private readonly hrPoints: HrPoint[] = [];
  /** Minutes 5–10 of the ride: power and heart rate, once known. */
  private baseline: { power: number; hr: number } | undefined;
  private baselineTried = false;
  private lastT: number | undefined;
  private lastPower: number | undefined;
  /** Time of the first power sample, on the session's clock (seconds). */
  startT: number | undefined;
  private minBalance: number;
  private totalJ = 0;
  private ridingS = 0;
  /** Seconds without a power sample (sensor dropout). */
  gapS = 0;

  constructor(readonly model: CriticalPowerModel) {
    this.tracker = new WBalanceTracker(model);
    this.minBalance = model.wPrime;
  }

  /** The state to save while the race goes on (see SessionSnapshot). */
  snapshot(): SessionSnapshot {
    const durationS = this.startT === undefined || this.lastT === undefined ? 0 : this.lastT - this.startT;
    return {
      balanceJ: this.tracker.remaining,
      minBalanceJ: this.minBalance,
      totalJ: this.totalJ,
      ridingS: this.ridingS,
      gapS: this.gapS,
      durationS,
      ...(this.lastT !== undefined && { lastT: this.lastT }),
      ...(this.baseline && { baseline: this.baseline }),
      ...(this.baselineTried && { baselineTried: true }),
    };
  }

  /**
   * Carries on from a saved state, as if its last sample had come at `atT` on this session's clock. The next sample
   * covers the time since then, so a pause longer than MAX_STEP_S is counted as a gap, never filled in.
   */
  restore(saved: SessionSnapshot, atT: number): void {
    this.tracker.restore(saved.balanceJ);
    this.minBalance = Math.min(saved.minBalanceJ, this.tracker.remaining);
    this.totalJ = saved.totalJ;
    this.ridingS = saved.ridingS;
    this.gapS = saved.gapS;
    this.points.length = 0;
    this.hrPoints.length = 0;
    this.lastT = atT;
    this.lastPower = undefined;
    this.startT = atT - saved.durationS;
    this.baseline = saved.baseline;
    // Minutes 5–10 are gone from memory once the race is past them: the drift is not worked out from a partial window.
    this.baselineTried = saved.baselineTried === true || saved.durationS > DRIFT_BASELINE_FROM_S;
  }

  /**
   * Adds a power sample at time tS (seconds, monotonic clock). Out-of-range values are ignored like missing samples;
   * a slightly negative power counts as 0 W (see NEGATIVE_POWER_TOLERANCE_W).
   * `onScreen`: read on a game's screen (see MAX_SCREEN_STEP_S).
   */
  addPower(watts: number, tS: number, onScreen = false): void {
    if (!inRange("power", watts)) return;
    const power = Math.max(0, watts);
    if (this.startT === undefined) this.startT = tS;
    const previous = this.lastT;
    if (previous !== undefined && tS <= previous) return;
    const before = this.lastPower;
    this.lastT = tS;
    this.lastPower = power;
    if (previous === undefined) return;
    const dt = tS - previous;
    if (dt <= MAX_STEP_S) this.addStep(power, tS, dt);
    else if (onScreen && before !== undefined && dt <= MAX_SCREEN_STEP_S) {
      // In short steps: the averages, the trend and the curves have no hole where the time is counted.
      const steps = Math.ceil(dt / MAX_STEP_S);
      for (let i = 1; i <= steps; i++) this.addStep((before + power) / 2, previous + (dt * i) / steps, dt / steps);
    } else this.gapS += dt;
  }

  /** `power` held for the `dt` seconds that end at tS. */
  private addStep(power: number, tS: number, dt: number): void {
    this.tracker.update(power, dt);
    this.minBalance = Math.min(this.minBalance, this.tracker.remaining);
    this.points.push({ t: tS, power, dt, balanceJ: this.tracker.remaining });
    if (this.startT !== undefined) this.trace.addPower(tS - this.startT, power, dt, this.tracker.percent);
    // Keep 10 minutes of history: enough for the 5-min average.
    while (this.points.length > 0 && (this.points[0] as Point).t < tS - 600) this.points.shift();
    this.totalJ += power * dt;
    this.ridingS += dt;
    this.captureBaseline();
  }

  /**
   * Average power over the last `windowS` seconds.
   * undefined if samples cover less than 80% of the window: we do not make it up.
   */
  average(windowS: number): number | undefined {
    if (this.lastT === undefined) return undefined;
    const from = this.lastT - windowS;
    let energy = 0;
    let covered = 0;
    for (const p of this.points) {
      if (p.t <= from) continue;
      const dt = Math.min(p.dt, p.t - from);
      energy += p.power * dt;
      covered += dt;
    }
    if (covered < 0.8 * windowS) return undefined;
    return energy / covered;
  }

  /**
   * Adds a heart-rate reading at time tS (same clock as the power samples). Readings are only averaged,
   * never integrated: a gap of more than MAX_HR_GAP_S makes the window unusable instead of being filled in.
   */
  addHr(hr: number, tS: number): void {
    if (!Number.isFinite(hr) || hr < 30 || hr > 230) return;
    const last = this.hrPoints.at(-1);
    if (last && tS <= last.t) return;
    this.hrPoints.push({ t: tS, hr });
    if (this.startT !== undefined) this.trace.addHr(tS - this.startT, hr);
    while (this.hrPoints.length > 0 && (this.hrPoints[0] as HrPoint).t < tS - 600) this.hrPoints.shift();
    this.captureBaseline();
  }

  /** Average heart rate over the last `windowS` seconds, or undefined when readings do not cover the window. */
  averageHr(windowS: number): number | undefined {
    const last = this.hrPoints.at(-1);
    return last ? this.hrBetween(last.t - windowS, last.t) : undefined;
  }

  /** Average heart rate between two times, or undefined when gaps longer than MAX_HR_GAP_S add up to over `missingS`. */
  private hrBetween(fromT: number, toT: number, missingS = 0): number | undefined {
    let previous = fromT;
    let missing = 0;
    let sum = 0;
    let count = 0;
    for (const p of this.hrPoints) {
      if (p.t <= fromT || p.t > toT) continue;
      if (p.t - previous > MAX_HR_GAP_S) missing += p.t - previous;
      previous = p.t;
      sum += p.hr;
      count += 1;
    }
    if (toT - previous > MAX_HR_GAP_S) missing += toT - previous;
    return count > 0 && missing <= missingS ? sum / count : undefined;
  }

  /** Average power between two times, or undefined when samples cover less than 80 % of the span. */
  private averageBetween(fromT: number, toT: number): number | undefined {
    let energy = 0;
    let covered = 0;
    for (const p of this.points) {
      const dt = Math.min(p.t, toT) - Math.max(p.t - p.dt, fromT);
      if (dt <= 0) continue;
      energy += p.power * dt;
      covered += dt;
    }
    return covered >= 0.8 * (toT - fromT) ? energy / covered : undefined;
  }

  /** Records minutes 5–10 of the ride once they are over (they leave the 10-minute buffers later). */
  private captureBaseline(): void {
    if (this.baselineTried || this.startT === undefined || this.lastT === undefined) return;
    const end = this.startT + DRIFT_BASELINE_FROM_S + DRIFT_WINDOW_S;
    const lastHr = this.hrPoints.at(-1)?.t;
    if (this.lastT < end || lastHr === undefined || lastHr < end) return;
    this.baselineTried = true;
    const power = this.averageBetween(end - DRIFT_WINDOW_S, end);
    const hr = this.hrBetween(end - DRIFT_WINDOW_S, end, BASELINE_MISSING_S);
    if (power !== undefined && hr !== undefined) this.baseline = { power, hr };
  }

  /**
   * Heart-rate drift in percent: heart rate over the last 5 minutes compared with minutes 5–10 of the ride, at the
   * same power (see HR_POWER_EXPONENT). Only when both efforts are comparable (within 20 % in power, and at least half
   * of CP): at a very different effort, heart rate differs for reasons that are not drift.
   */
  hrDriftPercent(): number | undefined {
    if (!this.baseline || this.lastT === undefined) return undefined;
    const power = this.average(DRIFT_WINDOW_S);
    const hr = this.averageHr(DRIFT_WINDOW_S);
    if (power === undefined || hr === undefined) return undefined;
    const base = this.baseline;
    if (power < 0.5 * this.model.cp || base.power < 0.5 * this.model.cp) return undefined;
    if (power > 1.2 * base.power || power < base.power / 1.2) return undefined;
    const expectedHr = base.hr * (power / base.power) ** HR_POWER_EXPONENT;
    return (hr / expectedHr - 1) * 100;
  }

  /**
   * Change of the W′ balance over the last minute, in percentage points of W′ (negative: draining).
   * Undefined until a minute of samples is there.
   */
  balanceTrendPercent(windowS = 60): number | undefined {
    if (this.lastT === undefined) return undefined;
    const target = this.lastT - windowS;
    let before: Point | undefined;
    for (const p of this.points) {
      if (p.t <= target) before = p;
      else break;
    }
    if (!before || target - before.t > MAX_STEP_S) return undefined;
    return ((this.tracker.remaining - before.balanceJ) / this.model.wPrime) * 100;
  }

  /** Seconds since the first sample of the session. */
  get elapsedS(): number {
    return this.startT === undefined || this.lastT === undefined ? 0 : this.lastT - this.startT;
  }

  get balanceJ(): number {
    return this.tracker.remaining;
  }

  get balancePercent(): number {
    return this.tracker.percent;
  }

  /** Summary for the post-race screen. */
  summary(): { durationS: number; avgPower: number | undefined; minBalancePercent: number; gapS: number } {
    const durationS = this.startT === undefined || this.lastT === undefined ? 0 : this.lastT - this.startT;
    return {
      durationS,
      avgPower: this.ridingS > 0 ? this.totalJ / this.ridingS : undefined,
      minBalancePercent: (this.minBalance / this.model.wPrime) * 100,
      gapS: this.gapS,
    };
  }
}
