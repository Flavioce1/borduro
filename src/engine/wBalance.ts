import type { CriticalPowerModel } from "./criticalPower";

/**
 * Tracks the remaining W′ balance, in joules.
 * Above cp, W′ is depleted; below cp, it recovers.
 * Recovery is an estimate, not a measurement: the time constant of Skiba's 2012 model, applied second by second. It is
 * too slow in repeated efforts and too fast just under cp (see docs/PHYSIOLOGY.md).
 *
 * The value can go negative: the profile is out of date, or this recovery is slower than the rider's.
 * The coach must then say so.
 */
export class WBalanceTracker {
  private balance: number;

  constructor(private readonly model: CriticalPowerModel) {
    this.balance = model.wPrime;
  }

  /** Updates the balance for `power` watts held for `dtS` seconds. */
  update(power: number, dtS: number): number {
    if (!(dtS > 0)) return this.balance;
    const { cp, wPrime } = this.model;
    if (power > cp) {
      this.balance -= (power - cp) * dtS;
    } else {
      const deficit = cp - power;
      const tau = 546 * Math.exp(-0.01 * deficit) + 316;
      this.balance += ((wPrime - this.balance) / tau) * dtS;
    }
    if (this.balance > wPrime) this.balance = wPrime;
    return this.balance;
  }

  /** Starts again from a balance saved earlier (a race resumed after a restart). */
  restore(balanceJ: number): void {
    if (Number.isFinite(balanceJ)) this.balance = Math.min(balanceJ, this.model.wPrime);
  }

  /** Remaining W′ in joules. */
  get remaining(): number {
    return this.balance;
  }

  /** Remaining W′ as a percentage of wPrime (can be negative). */
  get percent(): number {
    return (this.balance / this.model.wPrime) * 100;
  }
}
