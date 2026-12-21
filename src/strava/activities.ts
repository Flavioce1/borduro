import { MAX_POWER_W, powerCurve, toPerSecondPower, type PowerCurvePoint } from "../engine/powerCurve";
import { normalizedPower, type RideStats } from "../history/rideStats";
import type { Sample } from "../types";

/** A Strava ride kept on this computer: a summary and its power curve, never the raw streams. */
export interface StravaRide {
  id: string;
  name: string;
  /** Start in the rider's local time, stored as if it were UTC (Strava's `start_date_local`). */
  startLocalMs: number;
  /** Real start time (UTC). */
  startMs: number;
  distanceKm: number;
  movingMin: number;
  /** Ridden in a game (Zwift…) rather than outdoors. */
  virtual: boolean;
  /** Measured by a power meter (Strava's `device_watts`); estimated power is never used. */
  measuredPower: boolean;
  avgPowerW?: number;
  /** Normalized power, from the power stream (absent for rides read before it was kept). */
  npW?: number;
  avgHr?: number;
  /** Best efforts, empty when the ride has no measured power or its streams were not read yet. */
  curve: PowerCurvePoint[];
  /** True once the power streams were read (or the ride has no measured power to read). */
  complete: boolean;
}

const CYCLING = new Set(["Ride", "VirtualRide", "MountainBikeRide", "GravelRide"]);

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** Reads one item of `GET /athlete/activities`; undefined for anything that is not a ride with a pedal-powered bike. */
export function parseActivity(item: unknown): StravaRide | undefined {
  if (typeof item !== "object" || item === null) return undefined;
  const a = item as Record<string, unknown>;
  const sport = typeof a.sport_type === "string" ? a.sport_type : typeof a.type === "string" ? a.type : "";
  if (!CYCLING.has(sport)) return undefined;
  const id = typeof a.id === "number" || typeof a.id === "string" ? String(a.id) : undefined;
  const startMs = typeof a.start_date === "string" ? Date.parse(a.start_date) : NaN;
  const startLocalMs = typeof a.start_date_local === "string" ? Date.parse(a.start_date_local) : startMs;
  if (!id || !Number.isFinite(startMs) || !Number.isFinite(startLocalMs)) return undefined;

  const measuredPower = a.device_watts === true;
  const avgPower = num(a.average_watts);
  const avgHr = num(a.average_heartrate);
  return {
    id,
    name: typeof a.name === "string" ? a.name : "Ride",
    startLocalMs,
    startMs,
    distanceKm: Math.round(((num(a.distance) ?? 0) / 1000) * 10) / 10,
    movingMin: Math.round((num(a.moving_time) ?? 0) / 60),
    virtual: sport === "VirtualRide",
    measuredPower,
    ...(measuredPower && avgPower !== undefined && { avgPowerW: Math.round(avgPower) }),
    ...(avgHr !== undefined && { avgHr: Math.round(avgHr) }),
    curve: [],
    complete: !measuredPower,
  };
}

/**
 * Power curve of a ride from `GET /activities/{id}/streams?keys=time,watts&key_by_type=true`.
 * Missing values count as 0 W, as for FIT files (see toPerSecondPower).
 */
export function curveFromStreams(body: unknown): PowerCurvePoint[] {
  return summaryFromStreams(body).curve;
}

/** Power curve and normalized power of a ride, from its streams; the streams themselves are not kept. */
export function summaryFromStreams(body: unknown): { curve: PowerCurvePoint[]; npW?: number } {
  const streams = (typeof body === "object" && body !== null ? body : {}) as Record<string, { data?: unknown }>;
  const time = Array.isArray(streams.time?.data) ? (streams.time.data as unknown[]) : [];
  const watts = Array.isArray(streams.watts?.data) ? (streams.watts.data as unknown[]) : [];
  const samples: Sample[] = [];
  const n = Math.min(time.length, watts.length);
  for (let i = 0; i < n; i++) {
    const t = num(time[i]);
    if (t === undefined || t < 0) continue;
    const w = num(watts[i]);
    samples.push({ t, power: w !== undefined && w >= 0 && w < MAX_POWER_W ? w : 0 });
  }
  const perSecond = toPerSecondPower(samples);
  // Over the seconds recorded only: Strava's duration leaves the stops out too (see rideStatsFromSamples).
  const recorded = new Set(samples.map((s) => Math.floor(s.t)));
  const np = normalizedPower(perSecond.filter((_, i) => recorded.has(i)));
  return { curve: powerCurve(perSecond), ...(np !== undefined && { npW: Math.round(np) }) };
}

/** A Strava ride as the coach's history sees it: only measured power counts, estimated power is ignored. */
export function stravaRideStats(ride: StravaRide): RideStats {
  return {
    startMs: ride.startMs,
    durationS: ride.movingMin * 60,
    distanceKm: ride.distanceKm,
    ...(ride.measuredPower && ride.avgPowerW !== undefined && { avgPowerW: ride.avgPowerW }),
    ...(ride.measuredPower && ride.npW !== undefined && { npW: ride.npW }),
    ...(ride.avgHr !== undefined && { avgHr: ride.avgHr }),
    curve: ride.curve,
  };
}

/** Distance and time ridden over the last 7 days. */
export function weekSummary(rides: readonly StravaRide[], nowMs: number): { weekKm: number; weekHours: number } {
  const cutoff = nowMs - 7 * 86_400_000;
  const week = rides.filter((r) => r.startMs >= cutoff);
  const km = week.reduce((sum, r) => sum + r.distanceKm, 0);
  const min = week.reduce((sum, r) => sum + r.movingMin, 0);
  return { weekKm: Math.round(km * 10) / 10, weekHours: Math.round((min / 60) * 10) / 10 };
}

/**
 * Strava rides that are not already among the local FIT files: a Zwift ride uploaded to Strava is the same
 * effort as the FIT file in the Zwift folder. Both times are local times stored as UTC, so they compare directly.
 */
export function withoutLocalDuplicates<T extends { startLocalMs: number }>(
  rides: readonly T[],
  localStartsMs: readonly number[],
  toleranceMs = 10 * 60_000,
): T[] {
  const sorted = [...localStartsMs].sort((a, b) => a - b);
  return rides.filter((ride) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((sorted[mid] as number) < ride.startLocalMs) lo = mid + 1;
      else hi = mid;
    }
    const near = [sorted[lo - 1], sorted[lo]].filter((v): v is number => v !== undefined);
    return !near.some((start) => Math.abs(start - ride.startLocalMs) <= toleranceMs);
  });
}
