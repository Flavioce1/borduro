import type { CriticalPowerModel } from "./criticalPower";

/**
 * Suit la reserve d'energie restante (W' balance), en joules.
 * Au-dessus de cp la reserve se vide ; en dessous, elle se recharge.
 * La recharge suit le modele differentiel de Skiba (estimation, pas une mesure).
 *
 * La valeur peut devenir negative : cela signifie que le modele sous-estime
 * tes capacites (ou que ton profil est ancien). Le coach doit alors l'indiquer.
 */
export class WBalanceTracker {
  private balance: number;

  constructor(private readonly model: CriticalPowerModel) {
    this.balance = model.wPrime;
  }

  /** Met a jour la reserve pour une mesure de `power` watts tenue pendant `dtS` secondes. */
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

  /** Reserve restante en joules. */
  get remaining(): number {
    return this.balance;
  }

  /** Reserve restante en pourcentage de wPrime (peut etre negatif). */
  get percent(): number {
    return (this.balance / this.model.wPrime) * 100;
  }
}
