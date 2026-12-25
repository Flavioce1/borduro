import { sustainablePower, type CriticalPowerModel } from "../engine/criticalPower";
import { formOf, intensityFactor, LOAD_HISTORY_DAYS, rideLoad, trainingLoad, type Form } from "../engine/load";
import type { PowerCurvePoint } from "../engine/powerCurve";
import type { RideStats } from "../history/rideStats";

/**
 * What the coach knows about the rider before the ride, computed on this computer from the whole history
 * (Zwift files, imported files, Strava rides, the race journal) and sent as a few rounded aggregates.
 * Never a series, a date, a ride name or a place.
 */
export interface RiderFacts {
  /** Critical power and W′ of the profile (safety margin included), in W and kJ. */
  cpW: number;
  wPrimeKJ: number;
  weightKg?: number;
  /** Best efforts over the profile window, in watts (no safety margin: what the rider actually did, never typed). */
  best5sW?: number;
  best1minW?: number;
  best5minW?: number;
  best20minW?: number;
  /** Rides behind the profile, and age of the newest ride known, in days. */
  profileRides: number;
  newestRideDays?: number;
  /** Last 7 days: rides, hours, kilometers. Last 28 days: hours and kilometers. */
  weekRides: number;
  weekHours: number;
  weekKm: number;
  monthHours: number;
  monthKm: number;
  /** Days since the last hard ride (see HARD_* below). */
  daysSinceHard?: number;
  /** Freshness band from the training load (see src/engine/load.ts); absent when it cannot be computed honestly. */
  form?: Form;
  /** Usual heart rate when riding at critical power (±5 %), and the highest 10-second heart rate seen. */
  hrAtCp?: number;
  maxHrSeen?: number;
  /** Races ridden with Borduro (latest 20): count, typical duration and distance, how many emptied the reserve, blow-ups reported. */
  races?: number;
  raceMin?: number;
  raceKm?: number;
  racesEmptied?: number;
  racesBlewUp?: number;
}

/** What the race journal tells about one race. */
export interface RaceRecord {
  durationS: number;
  distanceM: number;
  minBalancePercent: number;
  bonked?: boolean;
}

const DAY_MS = 86_400_000;
/** A hard ride: intensity factor ≥ 0.85 for 20 minutes or more, or a 5-minute best ≥ 110 % of CP. */
const HARD_IF = 0.85;
const HARD_MIN_S = 1200;
const HARD_5MIN_OF_CP = 1.1;
/** Heart rate at CP: 1-minute blocks within ±5 % of CP, from the last 180 days, at least 10 minutes of them. */
const HR_CP_BAND = 0.05;
const HR_CP_DAYS = 180;
const HR_CP_MIN_MINUTES = 10;
/** The highest heart rate seen counts over two years: maximum heart rate changes slowly. */
const MAX_HR_DAYS = 730;
/** Rides with heart rate needed before the highest value seen counts as the rider's own (or one hard ride). */
const MAX_HR_MIN_RIDES = 5;
/** Freshness needs most of the recent riding to have a power-based load, and riding in most of the last 6 weeks. */
const FORM_MIN_POWER_SHARE = 0.8;
const FORM_MIN_WEEKS = 4;
/** A race "emptied the reserve" when its lowest reserve was at or under 5 %. */
const EMPTIED_PERCENT = 5;
const RACES_KEPT = 20;

const round1 = (v: number) => Math.round(v * 10) / 10;

function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

const at = (curve: readonly PowerCurvePoint[], windowS: number) => curve.find((p) => p.windowS === windowS)?.watts;

/** Heart rate usually seen at CP, from the steady blocks of recent rides; undefined without enough of them. */
export function heartRateAtCp(rides: readonly RideStats[], cp: number, nowMs: number): number | undefined {
  let minutes = 0;
  let hrSum = 0;
  for (const ride of rides) {
    if (nowMs - ride.startMs > HR_CP_DAYS * DAY_MS || !ride.hrBands) continue;
    for (const [band, m, hr] of ride.hrBands) {
      if (Math.abs(band - cp) <= HR_CP_BAND * cp) {
        minutes += m;
        hrSum += m * hr;
      }
    }
  }
  return minutes >= HR_CP_MIN_MINUTES ? Math.round(hrSum / minutes) : undefined;
}

function isHard(ride: RideStats, cp: number): boolean {
  const intensity = intensityFactor(ride, cp);
  if (intensity !== undefined && intensity >= HARD_IF && ride.durationS >= HARD_MIN_S) return true;
  const best5 = at(ride.curve, 300);
  return best5 !== undefined && best5 >= HARD_5MIN_OF_CP * cp;
}

/**
 * Why the training load says nothing honest about a day: less than 42 days of history, too much recent riding
 * without power, or too few weeks with a ride.
 */
export type LoadGap = "short-history" | "no-power" | "few-weeks";

/** What is missing at `atMs` to read fitness, fatigue and freshness; undefined when they can be trusted. */
export function loadGap(rides: readonly RideStats[], cp: number, atMs: number): LoadGap | undefined {
  const known = rides.filter((r) => r.startMs <= atMs);
  const first = known.reduce((m, r) => Math.min(m, r.startMs), Infinity);
  if (atMs - first < LOAD_HISTORY_DAYS * DAY_MS || known.length === 0) return "short-history";
  const recent = known.filter((r) => atMs - r.startMs <= LOAD_HISTORY_DAYS * DAY_MS);
  const recentS = recent.reduce((s, r) => s + r.durationS, 0);
  if (recentS === 0) return "few-weeks";
  const withPower = recent.filter((r) => rideLoad(r, cp) !== undefined);
  const withPowerS = withPower.reduce((s, r) => s + r.durationS, 0);
  if (withPowerS / recentS < FORM_MIN_POWER_SHARE) return "no-power";
  // A history with long holes starts the averages from nothing: the band would describe the gap, not the rider.
  const weeks = new Set(withPower.map((r) => Math.floor((atMs - r.startMs) / (7 * DAY_MS))));
  return weeks.size < FORM_MIN_WEEKS ? "few-weeks" : undefined;
}

/** The rides that have a training load, with it. */
export function rideLoads(rides: readonly RideStats[], cp: number): { startMs: number; load: number }[] {
  return rides.flatMap((r) => {
    const load = rideLoad(r, cp);
    return load === undefined ? [] : [{ startMs: r.startMs, load }];
  });
}

/**
 * Freshness going into today: the loads up to the end of yesterday, as on the Performance Manager Chart.
 * A ride earlier today shows in daysSinceHard and the weekly totals instead.
 */
function freshness(rides: readonly RideStats[], cp: number, nowMs: number): Form | undefined {
  if (loadGap(rides, cp, nowMs)) return undefined;
  const result = trainingLoad(rideLoads(rides.filter((r) => r.startMs <= nowMs), cp), nowMs - DAY_MS);
  return result ? formOf(result.freshness) : undefined;
}

export function buildRiderFacts(input: {
  model: CriticalPowerModel;
  /** Merged best efforts of the profile window. */
  curve: readonly PowerCurvePoint[];
  profileRides: number;
  /** Every ride known, deduplicated (a Zwift ride also on Strava counts once). */
  rides: readonly RideStats[];
  races?: readonly RaceRecord[];
  weightKg?: number;
  nowMs: number;
}): RiderFacts {
  const { model, curve, rides, nowMs } = input;
  const cp = model.cp;
  const past = rides.filter((r) => r.startMs <= nowMs);
  const within = (days: number) => past.filter((r) => nowMs - r.startMs <= days * DAY_MS);
  const week = within(7);
  const month = within(28);
  const hours = (list: readonly RideStats[]) => round1(list.reduce((s, r) => s + r.durationS, 0) / 3600);
  const km = (list: readonly RideStats[]) => Math.round(list.reduce((s, r) => s + (r.distanceKm ?? 0), 0));

  const newest = past.reduce<number | undefined>((m, r) => (m === undefined || r.startMs > m ? r.startMs : m), undefined);
  const lastHard = past.filter((r) => isHard(r, cp)).reduce<number | undefined>((m, r) => (m === undefined || r.startMs > m ? r.startMs : m), undefined);
  const withHr = past.filter((r) => nowMs - r.startMs <= MAX_HR_DAYS * DAY_MS && r.maxHr !== undefined);
  // One easy ride says nothing about the rider's highest heart rate: taking it as such would refuse every effort.
  const maxHrKnown = withHr.length >= MAX_HR_MIN_RIDES || withHr.some((r) => isHard(r, cp));
  const maxHrSeen = maxHrKnown ? withHr.reduce((m, r) => Math.max(m, r.maxHr as number), 0) : undefined;
  const hrAtCp = heartRateAtCp(past, cp, nowMs);
  const form = freshness(past, cp, nowMs);

  const races = (input.races ?? []).filter((r) => r.durationS >= 60).slice(0, RACES_KEPT);
  const raceMin = median(races.map((r) => r.durationS / 60));
  const raceKm = median(races.filter((r) => r.distanceM > 0).map((r) => r.distanceM / 1000));

  const best = (s: number) => {
    const w = at(curve, s);
    return w === undefined ? undefined : Math.round(w);
  };
  const facts: RiderFacts = {
    cpW: Math.round(cp),
    wPrimeKJ: round1(model.wPrime / 1000),
    profileRides: input.profileRides,
    weekRides: week.length,
    weekHours: hours(week),
    weekKm: km(week),
    monthHours: hours(month),
    monthKm: km(month),
  };
  if (input.weightKg !== undefined && input.weightKg > 0) facts.weightKg = round1(input.weightKg);
  const bests: [keyof RiderFacts, number][] = [["best5sW", 5], ["best1minW", 60], ["best5minW", 300], ["best20minW", 1200]];
  // Powers typed by the rider can be above every ride: what was ridden is then not their best. A best minute under the
  // 5-minute power comes from easy rides, like the best 5 seconds next to it: neither says what the rider can do.
  const reached = (s: number) => (best(s) ?? 0) >= Math.floor(sustainablePower(model, Math.max(s, 300)));
  for (const [key, s] of bests) {
    const w = best(s);
    if (w !== undefined && reached(Math.max(s, 60))) (facts as unknown as Record<string, number>)[key] = w;
  }
  if (newest !== undefined) facts.newestRideDays = Math.floor((nowMs - newest) / DAY_MS);
  if (lastHard !== undefined) facts.daysSinceHard = Math.floor((nowMs - lastHard) / DAY_MS);
  if (form) facts.form = form;
  if (hrAtCp !== undefined) facts.hrAtCp = hrAtCp;
  if (maxHrSeen !== undefined) facts.maxHrSeen = Math.round(maxHrSeen);
  if (races.length > 0) {
    facts.races = races.length;
    if (raceMin !== undefined) facts.raceMin = Math.round(raceMin);
    if (raceKm !== undefined) facts.raceKm = round1(raceKm);
    facts.racesEmptied = races.filter((r) => r.minBalancePercent <= EMPTIED_PERCENT).length;
    facts.racesBlewUp = races.filter((r) => r.bonked === true).length;
  }
  return facts;
}
