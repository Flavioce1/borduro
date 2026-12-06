/**
 * What a riding game can give Borduro, in one shape for every game.
 *
 * Each game is described by the capabilities it offers and, live, by the values it currently holds.
 * Every value carries its quality, so the rest of the app never has to guess where a number came from:
 * - "exact": read from the game itself (its ride file, its log, a companion app);
 * - "estimated": computed by Borduro from other data (e.g. speed from power and a physics model);
 * - "none": not available. Live values that are unknown are simply absent.
 *
 * A game plugs in with a static capability table and a `live(nowMs)` snapshot. The adapters stay thin:
 * the parsing and the models live in their own modules (src/race, src/sensors, src/game/virtualSpeed).
 */

import type { CourseProfile } from "../race/course";

export type Quality = "exact" | "estimated" | "none";

/** One way a game provides a capability, in order of preference. */
export interface CapabilitySource {
  quality: Exclude<Quality, "none">;
  /** Typical delay between the game and the value Borduro reads, in seconds. */
  typicalLagS?: number;
  /** Where the value comes from, for the diagnostics screen and the docs (English, not translated). */
  via: string;
  /** True when the rider has to install or enable something for this source to work. */
  optional?: boolean;
  /** True when no field test has confirmed this source yet (see docs/FIELD-TESTS.md). */
  untested?: boolean;
}

/** A capability with no source is "none". */
export type Capability = readonly CapabilitySource[];

export interface GameCapabilities {
  /** Distance covered and speed, live. */
  progress: Capability;
  /** Road grade under the rider, live. */
  grade: Capability;
  /** Elevation along the course, known before or during the ride. */
  courseProfile: Capability;
  /** The event: race or ride, its distance, its laps. */
  event: Capability;
  /** Riders nearby. Never stored: kept in memory during the race only. */
  ridersNearby: Capability;
  /** Finished rides, for the power profile. */
  rideHistory: Capability;
}

export type CapabilityName = keyof GameCapabilities;

/** Best quality a capability can reach (its first source), or "none". */
export function bestQuality(capability: Capability): Quality {
  return capability[0]?.quality ?? "none";
}

/** A live value with its quality and the time it refers to. */
export interface LiveValue<T> {
  value: T;
  quality: Exclude<Quality, "none">;
  /** Absolute time (ms) the value refers to: compare it with the current time to judge how fresh it is. */
  atMs: number;
}

export interface LiveProgress {
  /** Distance covered since the source started counting, in metres. */
  distanceM: number;
  /** Recent speed, in km/h. */
  speedKmh: number;
}

/** What the game holds right now. A missing field means "none": unknown, or too old for the adapter to use. */
export interface GameLiveState {
  progress?: LiveValue<LiveProgress>;
  /** Grade in percent (5 means 5 %). */
  gradePercent?: LiveValue<number>;
}

export type GameId = "zwift" | "sensors-only";

export interface GameAdapter {
  readonly id: GameId;
  readonly capabilities: GameCapabilities;
  /** Live values at `nowMs`. Pure read: calling it twice gives the same answer. */
  live(nowMs: number): GameLiveState;
  /** The profile of the route ridden, when the game's capabilities include one and it is known. */
  course?(): CourseProfile | undefined;
}
