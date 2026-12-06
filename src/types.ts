/** A single reading at one point in the race. */
export interface Sample {
  /** Seconds elapsed since the start of the race. */
  t: number;
  /** Power in watts. */
  power: number;
  /** Heart rate in bpm. */
  hr?: number;
  /** Cadence in rpm. */
  cadence?: number;
  /** Speed in km/h. */
  speedKmh?: number;
  /** Distance covered in metres. */
  distanceM?: number;
  /** Altitude in metres (the game's virtual altitude in a Zwift file). */
  altitudeM?: number;
}

/** What we know about the athlete before the race (computed from local FIT files). */
export interface AthleteProfile {
  /** Best 5-minute mean maximal power, in watts. */
  best5min: number;
  /** Best 20-minute mean maximal power, in watts. */
  best20min: number;
}

/**
 * A data source (replay, Sauce, Bluetooth...).
 * The rest of the app only knows this interface:
 * switching sources does not change the engine.
 */
export interface DataSource {
  /** Starts emitting samples. Resolves when the source runs out or is stopped. */
  start(onSample: (sample: Sample) => void): Promise<void>;
  stop(): void;
}
