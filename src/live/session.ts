import type { CriticalPowerModel } from "../engine/criticalPower";
import { WBalanceTracker } from "../engine/wBalance";

/**
 * Suit une course en direct : reserve W', moyennes de puissance, trous de donnees.
 * Chaque mesure de puissance compte pour le temps ecoule depuis la precedente.
 * Au-dela de MAX_STEP_S sans mesure, on ne devine pas ce qui s'est passe :
 * le trou est compte a part et la reserve n'est pas modifiee pendant ce temps.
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
  /** Secondes sans mesure de puissance (capteur coupe). */
  gapS = 0;

  constructor(readonly model: CriticalPowerModel) {
    this.tracker = new WBalanceTracker(model);
    this.minBalance = model.wPrime;
  }

  /** Ajoute une mesure de puissance a l'instant tS (secondes, horloge croissante). */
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
    // On garde 10 minutes d'historique : assez pour la moyenne 5 min.
    while (this.points.length > 0 && (this.points[0] as Point).t < tS - 600) this.points.shift();
    this.totalJ += power * dt;
    this.ridingS += dt;
  }

  /**
   * Puissance moyenne sur les `windowS` dernieres secondes.
   * undefined si moins de 80 % de la fenetre est couverte par des mesures : on n'invente pas.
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

  /** Resume pour l'ecran "apres la course". */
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
