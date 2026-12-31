import type { FitnessMachineStatus } from "../sensors/fitnessMachineStatus";
import { inRange, LIMITS } from "../sensors/liveReadings";
import { TrainerStatusLog } from "../sensors/trainerGrade";
import type { GameAdapter, GameCapabilities, GameLiveState } from "./adapter";
import { DEFAULT_RIDE_PARAMS, VirtualRide, type RideParams } from "./virtualSpeed";

/**
 * The game-independent layer: works with the rider's own trainer and sensors, with no game at all, or
 * next to a game that shares nothing live (Rouvy and MyWhoosh write no live ride file; their numbers can
 * be read on screen when the rider turns it on, see app/main/screenReader.ts).
 *
 * Speed and distance are estimated from power with the road-cycling model (virtualSpeed.ts), on the grade
 * the trainer reports (Fitness Machine Status), or on a flat road when it reports none. Always an
 * estimate: the game's own physics (draft, bike, rider height) are not seen.
 */
export const SENSORS_ONLY_CAPABILITIES: GameCapabilities = {
  progress: [{ quality: "estimated", typicalLagS: 1, via: "power sensor + road-cycling model" }],
  grade: [
    {
      quality: "estimated",
      typicalLagS: 1,
      via: "FTMS Fitness Machine Status: the grade the game sends the trainer, possibly scaled by the game",
      untested: true,
    },
  ],
  courseProfile: [],
  event: [],
  ridersNearby: [],
  rideHistory: [],
};

export interface SensorsOnlyOptions {
  /** Rider weight from the settings. Without it, no speed is estimated (it is never guessed). */
  riderKg?: number;
  /** Overrides of the model defaults, e.g. CdA and Crr from the calibration hook. */
  params?: Partial<Omit<RideParams, "riderKg">>;
}

export interface SensorsOnlyDetail {
  /** Why no speed is estimated, if none is. */
  missing?: "weight" | "power";
  /** Grade used for the last second: the trainer's, or a flat road because the trainer reports none. */
  gradeSource: "trainer" | "flat";
  /** Seconds integrated on the trainer's grade, and on an assumed flat road. */
  trainerGradeS: number;
  flatGradeS: number;
  /** Seconds left out because power stopped arriving (stale sensor). */
  gapS: number;
}

export class SensorsOnlyAdapter implements GameAdapter {
  readonly id = "sensors-only" as const;
  readonly capabilities = SENSORS_ONLY_CAPABILITIES;
  readonly trainer = new TrainerStatusLog();
  private ride: VirtualRide | undefined;
  private last: { watts: number; atMs: number } | undefined;
  private detailState: SensorsOnlyDetail = { gradeSource: "flat", trainerGradeS: 0, flatGradeS: 0, gapS: 0 };

  constructor(options: SensorsOnlyOptions = {}) {
    if (options.riderKg !== undefined && options.riderKg > 0) {
      this.ride = new VirtualRide({ ...DEFAULT_RIDE_PARAMS, ...options.params, riderKg: options.riderKg });
    }
  }

  /**
   * A power reading (W) at an absolute time (ms). Out-of-range values are left out, never used; a slightly negative
   * power counts as 0 W (see NEGATIVE_POWER_TOLERANCE_W).
   */
  onPower(power: number, atMs: number): void {
    if (!inRange("power", power)) return;
    const watts = Math.max(0, power);
    const previous = this.last;
    if (previous && atMs <= previous.atMs) return;
    this.last = { watts, atMs };
    if (!previous || !this.ride) return;
    const dtS = (atMs - previous.atMs) / 1000;
    if (dtS * 1000 > LIMITS.power.staleMs) {
      // The sensor dropped out: the gap is not integrated, so the distance does not move during it.
      this.detailState.gapS += dtS;
      return;
    }
    const grade = this.trainer.grade(previous.atMs);
    const onTrainer = grade.status === "ok";
    this.detailState.gradeSource = onTrainer ? "trainer" : "flat";
    if (onTrainer) this.detailState.trainerGradeS += dtS;
    else this.detailState.flatGradeS += dtS;
    this.ride.step(previous.watts, onTrainer ? grade.value : 0, dtS);
  }

  onTrainerStatus(status: FitnessMachineStatus, atMs: number): void {
    this.trainer.onStatus(status, atMs);
  }

  /** Starts counting the distance from zero again (e.g. at the start of a race). */
  reset(): void {
    if (this.ride) this.ride = new VirtualRide(this.ride.params);
    this.last = undefined;
    this.detailState = { gradeSource: "flat", trainerGradeS: 0, flatGradeS: 0, gapS: 0 };
  }

  get params(): RideParams | undefined {
    return this.ride?.params;
  }

  detail(): SensorsOnlyDetail {
    const missing = !this.ride ? "weight" : !this.last ? "power" : undefined;
    return { ...this.detailState, ...(missing && { missing }) };
  }

  /**
   * Progress is always "estimated", dated at the last power reading: when the sensor stops, the
   * distance stops too and the date shows how old it is.
   */
  live(nowMs: number): GameLiveState {
    const state: GameLiveState = {};
    if (this.ride && this.last) {
      state.progress = {
        value: { distanceM: this.ride.distanceM, speedKmh: this.ride.speedMs * 3.6 },
        quality: "estimated",
        atMs: this.last.atMs,
      };
    }
    const grade = this.trainer.grade(nowMs);
    const at = this.trainer.lastSimulation?.atMs;
    if (grade.status === "ok" && at !== undefined) state.gradePercent = { value: grade.value, quality: "estimated", atMs: at };
    return state;
  }
}
