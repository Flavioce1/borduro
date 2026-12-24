import { ReplaySource } from "../../../../src/adapters/replay";
import { averageSpeed } from "../../../../src/race/gameProgress";
import type { Sample } from "../../../../src/types";
import type { Progress } from "./raceDistance";

/** A recorded ride played back in place of the sensors and the game: its distance, speed and time. */
export class DemoRide {
  /** The last 5 minutes that carry a distance. */
  private recent: Sample[] = [];
  private last: Sample | undefined;
  private firstDistanceM: number | undefined;
  /** Resumed: file time of the last sample played before the restart. */
  private resumeT: number | undefined;

  constructor(
    private readonly samples: Sample[],
    private readonly speed: number,
  ) {}

  restore(t: number | undefined, firstDistanceM: number | undefined): void {
    this.resumeT = t;
    this.firstDistanceM = firstDistanceM;
  }

  /** Plays the ride, from where it stopped when resumed; returns how to stop it. */
  play(onSample: (s: Sample) => void): () => void {
    const from = this.resumeT;
    const samples = from === undefined ? this.samples : this.samples.filter((s) => s.t > from);
    const replay = new ReplaySource(samples, this.speed);
    void replay.start(onSample);
    return () => replay.stop();
  }

  add(s: Sample): void {
    if (s.distanceM !== undefined) {
      this.firstDistanceM ??= s.distanceM;
      this.recent.push(s);
      while (this.recent.length > 0 && (this.recent[0] as Sample).t < s.t - 300) this.recent.shift();
    }
    this.last = s;
  }

  progress(raceDistanceM: number): Progress | undefined {
    const doneM = this.doneM();
    if (doneM === undefined) return undefined;
    return { remainingM: Math.max(0, raceDistanceM - doneM), speedKmh: averageSpeed(this.recent, 300), lagS: 0 };
  }

  liveSpeedKmh(): number | undefined {
    return this.recent.length > 1 ? averageSpeed(this.recent, 30) : undefined;
  }

  doneM(): number | undefined {
    const last = this.recent[this.recent.length - 1];
    return last?.distanceM === undefined ? undefined : last.distanceM - (this.firstDistanceM ?? 0);
  }

  /** File time of the last sample played, before or after a restart. */
  get t(): number | undefined {
    return this.last?.t ?? this.resumeT;
  }

  /** What a resumed demo needs to carry on. */
  snapshot(): { demoT?: number; demoFirstDistanceM?: number } {
    return {
      ...(this.t !== undefined && { demoT: this.t }),
      ...(this.firstDistanceM !== undefined && { demoFirstDistanceM: this.firstDistanceM }),
    };
  }
}
