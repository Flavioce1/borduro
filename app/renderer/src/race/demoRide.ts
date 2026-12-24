import { ReplaySource } from "../../../../src/adapters/replay";
import type { CourseContext } from "../../../../src/coach/ahead";
import type { DemoRace } from "../../../../src/demo/demoRace";
import { averageSpeed } from "../../../../src/race/gameProgress";
import type { Sample } from "../../../../src/types";
import type { Progress } from "./raceDistance";

/** Gradient told to the coach: over the last metres ridden, as for the game's file (see RaceDistance.gradePct). */
const GRADE_M = 200;

/** A recorded or made-up ride played back in place of the sensors and the game: its distance, speed and time. */
export class DemoRide {
  /** The last 5 minutes that carry a distance. */
  private recent: Sample[] = [];
  private last: Sample | undefined;
  private firstDistanceM: number | undefined;
  /** Resumed: file time of the last sample played before the restart. */
  private resumeT: number | undefined;
  private played = false;

  constructor(
    private readonly samples: Sample[],
    private readonly speed: number,
    /** The demo offered in the app: its road is known. */
    private readonly tour?: DemoRace,
  ) {}

  /** The whole ride has been played. */
  get over(): boolean {
    return this.played;
  }

  restore(t: number | undefined, firstDistanceM: number | undefined): void {
    this.resumeT = t;
    this.firstDistanceM = firstDistanceM;
  }

  /** Plays the ride, from where it stopped when resumed; returns how to stop it. */
  play(onSample: (s: Sample) => void, onOver: () => void): () => void {
    const from = this.resumeT;
    const samples = from === undefined ? this.samples : this.samples.filter((s) => s.t > from);
    const replay = new ReplaySource(samples, this.speed);
    let stopped = false;
    void replay.start(onSample).then(() => {
      if (stopped) return;
      this.played = true;
      onOver();
    });
    return () => {
      stopped = true;
      replay.stop();
    };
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
    const remainingM = Math.max(0, raceDistanceM - doneM);
    return { remainingM, speedKmh: averageSpeed(this.recent, 300), lagS: 0, ...(this.tour && remainingM === 0 && { finished: true }) };
  }

  liveSpeedKmh(): number | undefined {
    return this.recent.length > 1 ? averageSpeed(this.recent, 30) : undefined;
  }

  doneM(): number | undefined {
    const last = this.recent[this.recent.length - 1];
    return last?.distanceM === undefined ? undefined : last.distanceM - (this.firstDistanceM ?? 0);
  }

  courseContext(): CourseContext | undefined {
    const positionM = this.doneM();
    return this.tour && positionM !== undefined ? { profile: this.tour.course, road: this.tour.road, positionM } : undefined;
  }

  gradePct(): number | undefined {
    const last = this.recent.at(-1);
    const from = last && this.recent.findLast((s) => (s.distanceM ?? 0) <= (last.distanceM ?? 0) - GRADE_M);
    if (!this.tour || last?.altitudeM === undefined || from?.altitudeM === undefined) return undefined;
    return ((last.altitudeM - from.altitudeM) / ((last.distanceM ?? 0) - (from.distanceM ?? 0))) * 100;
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
