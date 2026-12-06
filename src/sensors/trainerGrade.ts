import type { FitnessMachineStatus, IndoorBikeSimulation } from "./fitnessMachineStatus";

/**
 * The grade the game asks the trainer to simulate, as the trainer reports it (Fitness Machine Status).
 *
 * Nothing guarantees it arrives: the trainer may not notify a second app, or the game may drive it
 * through another protocol. So the grade is "missing" until a value arrives, and "stale" when the last
 * one is older than GRADE_STALE_MS. The trainer notifies on change only (FTMS 4.17.1), so a long, steady
 * road also goes stale: the field test will tell whether games resend the same grade.
 *
 * Note that this is the grade sent to the trainer, which a game may scale (Zwift's "trainer
 * difficulty" setting scales it): it is not always the road grade.
 */

export const GRADE_STALE_MS = 30_000;
/** Steeper than this is not a road: the value is reported as rejected. */
export const MAX_GRADE_PERCENT = 40;

export type GradeReading =
  | { status: "missing" }
  | { status: "ok" | "stale"; value: number; ageMs: number }
  | { status: "aberrant"; lastRaw: number; ageMs: number };

export class TrainerStatusLog {
  /** Every status notification received, whatever its op code. */
  notifications = 0;
  /** Simulation parameter notifications (the ones that carry the grade). */
  simulations = 0;
  last: { status: FitnessMachineStatus; atMs: number } | undefined;
  lastSimulation: { simulation: IndoorBikeSimulation; atMs: number } | undefined;

  onStatus(status: FitnessMachineStatus, atMs: number): void {
    this.notifications++;
    this.last = { status, atMs };
    if (status.kind === "indoor-bike-simulation") {
      this.simulations++;
      this.lastSimulation = { simulation: status.simulation, atMs };
    } else if (status.kind === "reset") {
      // The trainer went back to its defaults: the previous grade no longer applies.
      this.lastSimulation = undefined;
    }
  }

  grade(nowMs: number): GradeReading {
    const s = this.lastSimulation;
    if (!s) return { status: "missing" };
    const ageMs = nowMs - s.atMs;
    const value = s.simulation.gradePercent;
    if (!Number.isFinite(value) || Math.abs(value) > MAX_GRADE_PERCENT) return { status: "aberrant", lastRaw: value, ageMs };
    return { status: ageMs > GRADE_STALE_MS ? "stale" : "ok", value, ageMs };
  }
}
