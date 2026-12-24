/** Wall clock ahead of the monotonic one by more than this at once: the computer slept (or its clock was set). */
const SLEEP_MIN_S = 5;

/**
 * The clock of the race's power samples (seconds, never going back), which also counts the time the computer slept.
 *
 * On macOS and Linux `performance.now()` stops during sleep: the last sample before it and the first one after would
 * look one second apart, and an hour with the lid closed would pass for riding. Compared with the wall clock, the time
 * asleep shows, and the session counts it as a gap.
 */
export class RideClock {
  private sleptS = 0;
  private driftS: number;

  constructor(
    private readonly monotonicS: () => number = () => performance.now() / 1000,
    private readonly wallMs: () => number = Date.now,
  ) {
    this.driftS = this.drift();
  }

  private drift(): number {
    return this.wallMs() / 1000 - this.monotonicS();
  }

  /** Time now on this clock. */
  now(): number {
    return this.at(this.monotonicS());
  }

  /** Time on this clock of a reading just stamped with `performance.now()` (in seconds). */
  at(monotonicS: number): number {
    const driftS = this.drift();
    const jumpS = driftS - this.driftS;
    // Followed at every call: small corrections of the wall clock never add up to a sleep.
    this.driftS = driftS;
    if (jumpS > SLEEP_MIN_S) this.sleptS += jumpS;
    return monotonicS + this.sleptS;
  }
}
