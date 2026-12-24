import type { CriticalPowerModel } from "./criticalPower";

/**
 * Tracks the remaining W′ balance, in joules.
 * Above cp, W′ is depleted by the energy spent above it. Below cp, what was spent comes back exponentially, with the
 * time constant of Skiba's differential model: τ = W′ / (cp − power). Nothing comes back at cp, little just under it.
 *
 * Recovery is an estimate, not a measurement: close in repeated efforts, it refills too fast in the minutes after the
 * reserve has been emptied (see docs/PHYSIOLOGY.md).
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
      // The exact solution for a constant power over the step: the length of the step does not matter.
      const spent = wPrime - this.balance;
      this.balance = wPrime - spent * Math.exp((-(cp - power) * dtS) / wPrime);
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
