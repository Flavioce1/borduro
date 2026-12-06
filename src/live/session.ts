import type { CriticalPowerModel } from "../engine/criticalPower";
import { WBalanceTracker } from "../engine/wBalance";

/**
 * Tracks a live race: W′ balance, power averages, data gaps.
 * Each power sample covers the time elapsed since the previous one.
 * After more than MAX_STEP_S without a sample, we do not guess what happened:
 * the gap is counted separately and W′ balance is left unchanged over it.
 */
export const MAX_STEP_S = 3;

interface Point {
  t: number;
  power: number;
  dt: number;
}

export class RaceSession {
  private readonly tracker: WBalanceTracker;
  private readonly points: Point[] = [];
  private lastT: number | undefined;
  private startT: number | undefined;
  private minBalance: number;
  private totalJ = 0;
  private ridingS = 0;
  /** Seconds without a power sample (sensor dropout). */
  gapS = 0;

  constructor(readonly model: CriticalPowerModel) {
    this.tracker = new WBalanceTracker(model);
    this.minBalance = model.wPrime;
  }

  /** Adds a power sample at time tS (seconds, monotonic clock). */
  addPower(power: number, tS: number): void {
    if (this.startT === undefined) this.startT = tS;
    const previous = this.lastT;
    if (previous !== undefined && tS <= previous) return;
    this.lastT = tS;
    if (previous === undefined) return;
    const dt = tS - previous;
    if (dt > MAX_STEP_S) {
      this.gapS += dt;
      return;
    }
    this.tracker.update(power, dt);
    this.minBalance = Math.min(this.minBalance, this.tracker.remaining);
    this.points.push({ t: tS, power, dt });
    // Keep 10 minutes of history: enough for the 5-min average.
    while (this.points.length > 0 && (this.points[0] as Point).t < tS - 600) this.points.shift();
    this.totalJ += power * dt;
    this.ridingS += dt;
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
