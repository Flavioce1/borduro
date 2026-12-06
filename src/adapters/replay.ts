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
  private paused = false;
  private speed: number;
  private wake: (() => void) | undefined;

  constructor(
    private readonly samples: readonly Sample[],
    speed = 1,
  ) {
    if (!(speed > 0)) throw new Error("speed doit etre positif.");
    this.speed = speed;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  get currentSpeed(): number {
    return this.speed;
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.wake?.();
    this.wake = undefined;
  }

  setSpeed(speed: number): void {
    if (!(speed > 0)) throw new Error("speed doit etre positif.");
    this.speed = speed;
    this.wake?.();
    this.wake = undefined;
  }

  async start(onSample: (sample: Sample) => void): Promise<void> {
    this.stopped = false;
    this.paused = false;
    let previousT: number | undefined;
    for (const sample of this.samples) {
      if (this.stopped) return;
      while (this.paused && !this.stopped) {
        await new Promise<void>((resolve) => {
          this.wake = resolve;
        });
      }
      if (this.stopped) return;
      if (previousT !== undefined && Number.isFinite(this.speed)) {
        const waitMs = ((sample.t - previousT) * 1000) / this.speed;
        if (waitMs > 0) await this.sleep(waitMs);
      }
      if (this.stopped) return;
      while (this.paused && !this.stopped) {
        await new Promise<void>((resolve) => {
          this.wake = resolve;
        });
      }
      if (this.stopped) return;
      previousT = sample.t;
      onSample(sample);
    }
  }

  stop(): void {
    this.stopped = true;
    this.paused = false;
    this.wake?.();
    this.wake = undefined;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        if (this.wake === done) this.wake = undefined;
        resolve();
      };
      this.wake = done;
      const timer = setTimeout(done, ms);
    });
  }
}
