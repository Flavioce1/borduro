export type RiderCategory = "A+" | "A" | "B" | "C" | "D";

export interface RiderRecentRide {
  date: string;
  name: string;
  distanceKm: number;
  avgPowerW?: number;
  avgHr?: number;
  durationMin: number;
}

/**
 * Nearby rider read live (kept in memory only, never written to disk).
 * gapS > 0: rider ahead of you. gapS < 0: rider behind you.
 */
export interface NearbyRider {
  id: string;
  firstName?: string;
  lastName?: string;
  name: string;
  /** ISO alpha-2 country code (e.g. "FR", "GB", "BE"). */
  country?: string;
  /** Emoji flag derived from the country code. */
  flag?: string;
  team?: string;
  gapS: number;
  gapDistanceM?: number;
  powerW?: number;
  wkg?: number;
  hr?: number;
  cadence?: number;
  speedKmh?: number;
  draftW?: number;
  distanceM?: number;
  weightKg?: number;
  ftpW?: number;
  category?: RiderCategory;
  racingScore?: number;
  ftpWkg?: number;
  /** Best efforts seen during the current ride (Sauce stats.power.peaks). */
  peak5sW?: number;
  peak1mW?: number;
  peak5mW?: number;
  avgPowerW?: number;
  avgHr?: number;
  /** Latest known rides, if an external source provides them. */
  recentRides?: RiderRecentRide[];
}

export interface RivalGroup {
  /** Average gap of the group to you, in seconds (> 0 ahead). */
  gapS: number;
  avgPowerW?: number;
  avgWkg?: number;
  speedKmh?: number;
  size: number;
  riders: NearbyRider[];
}

export interface SelfGameTelemetry {
  powerW?: number;
  hr?: number;
  cadence?: number;
  speedKmh?: number;
  distanceM?: number;
  /** Exact remaining distance of the Zwift race (m), if provided by Sauce. */
  remainingM?: number;
  /** Total distance of the Zwift event (m), if known. */
  eventDistanceM?: number;
  /** Event or route name, if available. */
  eventName?: string;
}

export interface RivalsSnapshot {
  updatedAtMs: number;
  source: "sauce" | "replay";
  nearby: NearbyRider[];
  /** Live data for the watched rider (watching: true) when Sauce provides it. */
  self?: SelfGameTelemetry;
}
