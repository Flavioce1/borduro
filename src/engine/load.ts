/**
 * Training load and freshness, from power only.
 *
 * Method (stated so it can be checked):
 * - Load of a ride = hours × (NP / CP)² × 100: the TSS formula, with critical power standing in for FTP. The CP
 *   given here carries the profile's safety margin (5 % by default), so the load reads about 12 % above a TSS built on
 *   95 % of the 20-minute power (see docs/PHYSIOLOGY.md). NP is the normalized power; when only the average power is
 *   known (older Strava summaries), the average is used, which under-counts variable rides. A ride without measured
 *   power has no load: it is counted in time and distance only.
 * - Fitness (chronic load) and fatigue (acute load) are exponentially weighted daily averages over 42 and 7 days
 *   (the Performance Manager Chart, a simplification of Banister's impulse-response model: same constants for
 *   everybody, and no prediction of performance). Both start from the average daily load of the first 42 days: the
 *   history usually begins when the app was installed, not when the rider started training, and starting from zero
 *   would read a steady rider as tired for months.
 * - Freshness = fitness − fatigue, at the end of yesterday (going into today). It is reported only when the history
 *   is long enough (42 days), most of the last 42 days of riding has a power-based load, and there was riding in at
 *   least 4 of the last 6 weeks (see src/coach/rider.ts); otherwise the coach is told nothing about freshness.
 * Heart rate plays no part in the load: no heart-rate load is mixed in.
 */

export interface LoadInput {
  startMs: number;
  durationS: number;
  npW?: number;
  avgPowerW?: number;
}

const DAY_MS = 86_400_000;
const CHRONIC_DAYS = 42;
const ACUTE_DAYS = 7;

/** Load of one ride (TSS-like points), or undefined without power. */
export function rideLoad(ride: LoadInput, cp: number): number | undefined {
  const power = ride.npW ?? ride.avgPowerW;
  if (power === undefined || !(power > 0) || !(cp > 0) || !(ride.durationS > 0)) return undefined;
  const intensity = power / cp;
  return (ride.durationS / 3600) * intensity * intensity * 100;
}

/** Intensity factor: normalized (or average) power over critical power. */
export function intensityFactor(ride: LoadInput, cp: number): number | undefined {
  const power = ride.npW ?? ride.avgPowerW;
  return power !== undefined && power > 0 && cp > 0 ? power / cp : undefined;
}

export type Form = "fresh" | "normal" | "tired" | "very-tired";

/**
 * Freshness band. The thresholds are a coaching convention around the Performance Manager Chart, not a measurement:
 * above +10 rested, −10 to +10 neutral, −25 to −10 productive fatigue, below −25 deep fatigue.
 */
export function formOf(freshness: number): Form {
  if (freshness >= 10) return "fresh";
  if (freshness >= -10) return "normal";
  if (freshness >= -25) return "tired";
  return "very-tired";
}

export interface TrainingLoad {
  /** Chronic load (fitness), points per day. */
  chronic: number;
  /** Acute load (fatigue), points per day. */
  acute: number;
  /** chronic − acute. */
  freshness: number;
}

export interface DailyLoad extends TrainingLoad {
  /** Day number since the Unix epoch, in UTC. */
  day: number;
}

/**
 * Runs the two exponential averages day by day, from the first ride to `nowMs` (the day of `nowMs` included), and
 * gives the values at the end of each day.
 * Days are counted in UTC: a ride late in the evening may land on the next day, which does not change the trend.
 */
export function dailyTrainingLoad(rides: readonly { startMs: number; load: number }[], nowMs: number): DailyLoad[] {
  if (rides.length === 0) return [];
  const dayOf = (ms: number) => Math.floor(ms / DAY_MS);
  const today = dayOf(nowMs);
  const first = Math.min(...rides.map((r) => dayOf(r.startMs)));
  if (first > today) return [];
  const daily = new Map<number, number>();
  for (const r of rides) {
    const d = dayOf(r.startMs);
    if (d <= today) daily.set(d, (daily.get(d) ?? 0) + r.load);
  }
  let seed = 0;
  for (let d = first; d < first + CHRONIC_DAYS; d++) seed += daily.get(d) ?? 0;
  seed /= CHRONIC_DAYS;
  let chronic = seed;
  let acute = seed;
  const days: DailyLoad[] = [];
  for (let d = first; d <= today; d++) {
    const load = daily.get(d) ?? 0;
    chronic += (load - chronic) / CHRONIC_DAYS;
    acute += (load - acute) / ACUTE_DAYS;
    days.push({ day: d, chronic, acute, freshness: chronic - acute });
  }
  return days;
}

/** The two averages at the end of the day of `nowMs`. */
export function trainingLoad(rides: readonly { startMs: number; load: number }[], nowMs: number): TrainingLoad | undefined {
  const last = dailyTrainingLoad(rides, nowMs).at(-1);
  return last && { chronic: last.chronic, acute: last.acute, freshness: last.freshness };
}

export const LOAD_HISTORY_DAYS = CHRONIC_DAYS;
