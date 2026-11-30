import type { DataSource, Sample } from "../types";

/**
 * Rejoue une liste de mesures enregistrees, comme si elles arrivaient en direct.
 * Permet de developper et tester sans lancer Zwift.
 *
 * speed = 1 : temps reel. speed = 10 : dix fois plus vite.
 * speed = Infinity : aucune attente (ideal pour les tests).
 */
export class ReplaySource implements DataSource {
  private stopped = false;

  constructor(
    private readonly samples: readonly Sample[],
    private readonly speed: number = 1,
  ) {
    if (!(speed > 0)) throw new Error("speed doit etre positif.");
  }

  async start(onSample: (sample: Sample) => void): Promise<void> {
    this.stopped = false;
    let previousT: number | undefined;
    for (const sample of this.samples) {
      if (this.stopped) return;
      if (previousT !== undefined && Number.isFinite(this.speed)) {
        const waitMs = ((sample.t - previousT) * 1000) / this.speed;
        if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
      previousT = sample.t;
      onSample(sample);
    }
  }

  stop(): void {
    this.stopped = true;
  }
}
