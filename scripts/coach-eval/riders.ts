/**
 * The riders, roads and other riders of the scenarios (scenarios.ts). Every name and figure here is invented: four
 * riders who share no figure, so that nothing can be learned from one set of numbers.
 */
import type { AnswerContext } from "../../src/coach/answer";
import type { CourseContext } from "../../src/coach/ahead";
import type { RiderFacts } from "../../src/coach/rider";
import { DEFAULT_RIDE_PARAMS } from "../../src/game/virtualSpeed";
import { buildCourse, STEP_M, type CourseProfile, type RouteKey } from "../../src/race/course";
import type { NearbyRider, RivalsSnapshot } from "../../src/rivals/types";

export const ok = (value: number) => ({ status: "ok" as const, value });
/** A signal that was there and stopped. */
export const lost = (lastRaw: number, ageS: number) => ({ status: "stale" as const, lastRaw, ageMs: ageS * 1000 });

const modelOf = (r: RiderFacts) => ({ cp: r.cpW, wPrime: r.wPrimeKJ * 1000 });

// The first rider: average in everything, known from 48 rides.

export const RIDER: RiderFacts = {
  cpW: 260,
  wPrimeKJ: 18,
  weightKg: 72,
  best5sW: 950,
  best1minW: 480,
  best5minW: 330,
  best20minW: 280,
  profileRides: 48,
  newestRideDays: 1,
  weekRides: 4,
  weekHours: 6.5,
  weekKm: 190,
  monthHours: 24,
  monthKm: 700,
  daysSinceHard: 4,
  form: "normal",
  hrAtCp: 166,
  maxHrSeen: 191,
  races: 8,
  raceMin: 50,
  raceKm: 32,
  racesEmptied: 5,
  racesBlewUp: 2,
};

/** A race, 2 km from the line, reserve at 70 %, riding at threshold. */
export const RACE: AnswerContext = {
  model: modelOf(RIDER),
  power: ok(262),
  hr: ok(158),
  cadence: ok(92),
  balanceJ: 12_600,
  avg30s: 262,
  avg3min: 255,
  avg5min: 250,
  balanceTrend: -1,
  hrDriftPct: 2,
  weightKg: 72,
  rider: RIDER,
  speedKmh: 40,
  elapsedS: 2400,
  doneM: 28_000,
  progress: { remainingM: 2000, speedKmh: 40 },
};

/** A ride, 90 minutes in, steady endurance. */
export const RIDE: AnswerContext = {
  ...RACE,
  mode: "ride",
  power: ok(185),
  hr: ok(138),
  avg30s: 186,
  avg3min: 184,
  avg5min: 183,
  balanceJ: 17_000,
  balanceTrend: 0,
  hrDriftPct: 4,
  speedKmh: 31,
  elapsedS: 5400,
  doneM: 46_000,
  progress: undefined,
};

// A light climber: a low threshold in watts, a high one per kilo, a heart that beats fast, rested.

export const CLIMBER: RiderFacts = {
  cpW: 204,
  wPrimeKJ: 12.5,
  weightKg: 53,
  best5sW: 640,
  best1minW: 365,
  best5minW: 249,
  best20minW: 216,
  profileRides: 74,
  newestRideDays: 2,
  weekRides: 6,
  weekHours: 9.4,
  weekKm: 243,
  monthHours: 37,
  monthKm: 960,
  daysSinceHard: 3,
  form: "fresh",
  hrAtCp: 175,
  maxHrSeen: 199,
  races: 14,
  raceMin: 68,
  raceKm: 39,
  racesEmptied: 4,
  racesBlewUp: 1,
};

/** A long race, 8.4 km from the line, reserve at 62 %, just under threshold. */
export const CLIMBER_RACE: AnswerContext = {
  model: modelOf(CLIMBER),
  power: ok(199),
  hr: ok(172),
  cadence: ok(96),
  balanceJ: 7750,
  avg30s: 201,
  avg3min: 198,
  avg5min: 197,
  balanceTrend: 1,
  hrDriftPct: 3,
  weightKg: 53,
  rider: CLIMBER,
  speedKmh: 36,
  elapsedS: 3660,
  doneM: 36_600,
  progress: { remainingM: 8400, speedKmh: 36 },
};

/** An easy ride, an hour and a quarter in. */
export const CLIMBER_RIDE: AnswerContext = {
  ...CLIMBER_RACE,
  mode: "ride",
  power: ok(134),
  hr: ok(142),
  cadence: ok(88),
  balanceJ: 12_500,
  avg30s: 133,
  avg3min: 132,
  avg5min: 134,
  balanceTrend: 0,
  hrDriftPct: 4,
  speedKmh: 27,
  elapsedS: 4500,
  doneM: 33_700,
  progress: undefined,
};

// A heavy sprinter: huge short efforts, a threshold high in watts and modest per kilo, blows up often.

export const SPRINTER: RiderFacts = {
  cpW: 322,
  wPrimeKJ: 27,
  weightKg: 91,
  best5sW: 1430,
  best1minW: 745,
  best5minW: 412,
  best20minW: 345,
  profileRides: 118,
  newestRideDays: 3,
  weekRides: 5,
  weekHours: 7.8,
  weekKm: 262,
  monthHours: 29,
  monthKm: 1010,
  daysSinceHard: 6,
  form: "normal",
  hrAtCp: 161,
  maxHrSeen: 184,
  races: 19,
  raceMin: 41,
  raceKm: 28,
  racesEmptied: 15,
  racesBlewUp: 7,
};

/** A fast race, 6 km from the line, reserve at 88 %, sheltered in the group. */
export const SPRINTER_RACE: AnswerContext = {
  model: modelOf(SPRINTER),
  power: ok(296),
  hr: ok(154),
  cadence: ok(101),
  balanceJ: 23_760,
  avg30s: 298,
  avg3min: 305,
  avg5min: 309,
  balanceTrend: 5,
  hrDriftPct: 1,
  weightKg: 91,
  rider: SPRINTER,
  speedKmh: 44,
  elapsedS: 1920,
  doneM: 22_900,
  progress: { remainingM: 6000, speedKmh: 44 },
};

/** A ride, 50 minutes in, light endurance. */
export const SPRINTER_RIDE: AnswerContext = {
  ...SPRINTER_RACE,
  mode: "ride",
  power: ok(207),
  hr: ok(129),
  cadence: ok(84),
  balanceJ: 27_000,
  avg30s: 209,
  avg3min: 206,
  avg5min: 204,
  balanceTrend: 0,
  hrDriftPct: 3,
  speedKmh: 33,
  elapsedS: 3000,
  doneM: 27_200,
  progress: undefined,
};

// A beginner known from four rides: no usual heart rate, no freshness, no race yet.

export const BEGINNER: RiderFacts = {
  cpW: 148,
  wPrimeKJ: 9,
  weightKg: 83,
  best5sW: 520,
  best1minW: 285,
  best5minW: 178,
  best20minW: 156,
  profileRides: 4,
  newestRideDays: 5,
  weekRides: 2,
  weekHours: 1.6,
  weekKm: 37,
  monthHours: 3.2,
  monthKm: 74,
};

/** A first race, 5 km from the line, reserve at 45 % and going down. */
export const BEGINNER_RACE: AnswerContext = {
  model: modelOf(BEGINNER),
  power: ok(153),
  hr: ok(171),
  cadence: ok(77),
  balanceJ: 4050,
  avg30s: 155,
  avg3min: 153,
  avg5min: 150,
  balanceTrend: -4,
  hrDriftPct: 6,
  weightKg: 83,
  rider: BEGINNER,
  speedKmh: 30,
  elapsedS: 1500,
  doneM: 12_300,
  progress: { remainingM: 5000, speedKmh: 30 },
};

/** A short ride, 20 minutes in. */
export const BEGINNER_RIDE: AnswerContext = {
  ...BEGINNER_RACE,
  mode: "ride",
  power: ok(101),
  hr: ok(136),
  cadence: ok(72),
  balanceJ: 9000,
  avg30s: 103,
  avg3min: 102,
  avg5min: 99,
  balanceTrend: 0,
  hrDriftPct: 2,
  speedKmh: 25,
  elapsedS: 1200,
  doneM: 8100,
  progress: undefined,
};

/** A made-up road from its stretches: how long (m) and how steep (%), known from one earlier ride. */
function road(name: string, stretches: readonly (readonly [lengthM: number, gradePct: number])[]): CourseProfile {
  const altM = [20];
  for (const [lengthM, gradePct] of stretches) {
    for (let m = 0; m < lengthM; m += STEP_M) altM.push((altM.at(-1) as number) + (STEP_M * gradePct) / 100);
  }
  const route: RouteKey = { name, routeM: (altM.length - 1) * STEP_M, leadinM: 0 };
  return buildCourse({ route }, [{ route, track: { fromM: 0, stepM: STEP_M, altM } }]) as CourseProfile;
}

/** The rider's position on a road. */
const at = (profile: CourseProfile, riderKg: number) => (positionM: number): CourseContext => ({
  profile,
  road: { params: { ...DEFAULT_RIDE_PARAMS, riderKg }, speedRatio: 1.1 },
  positionM,
});

/** 30 km, flat until the last 1.5 km, which climb. */
export const onHillFinish = at(road("Made-up Hill Finish", [[28_500, 0], [1500, 5]]), 72);
/** 26 km of plain. */
export const onFlatRoad = at(road("Made-up Plain", [[26_000, 0]]), 83);
/** 42 km: a long climb from 34 km, then down to the end. */
export const onLongClimb = at(road("Made-up Long Climb", [[34_000, 0], [5200, 7], [2800, -5]]), 53);
/** 45 km: over the top at 30 km, a descent from 35 km, then flat. */
export const onDescent = at(road("Made-up Descent", [[24_000, 0], [6000, 4], [5000, 0], [3600, -6], [6400, 0]]), 91);

/** Never stale, whenever the scenarios run. */
const ridersAround = (...nearby: NearbyRider[]): RivalsSnapshot => ({ updatedAtMs: Number.MAX_SAFE_INTEGER, source: "replay", nearby });

/** One stronger up the road, two in the group (one over his limit), one dropped. */
export const RIVALS = ridersAround(
  { id: "1", name: "Rider One", gapS: 12, powerW: 330, wkg: 4.7, hr: 168, ftpW: 320, category: "A" },
  { id: "2", name: "Rider Two", gapS: 0.6, powerW: 270, wkg: 3.8, hr: 181, ftpW: 265, category: "B" },
  { id: "3", name: "Rider Three", gapS: -0.8, powerW: 255, wkg: 3.6, hr: 160, ftpW: 275, category: "B" },
  { id: "4", name: "Rider Four", gapS: -9, powerW: 210, wkg: 3, hr: 172, ftpW: 240, category: "C" },
);
/** Two riders far stronger than the climber, 14 s up the road. */
export const STRONG_RIDER = ridersAround(
  { id: "11", name: "Rider Eleven", gapS: 14, powerW: 341, wkg: 5.2, hr: 163, ftpW: 352, category: "A+" },
  { id: "12", name: "Rider Twelve", gapS: 15.5, powerW: 296, wkg: 5, hr: 167, ftpW: 301, category: "A" },
);
/** A small group 5 s ahead of the climber, at an even pace. */
export const SMALL_GAP = ridersAround(
  { id: "21", name: "Rider Twenty-one", gapS: 4.7, powerW: 206, wkg: 3.7, hr: 159, ftpW: 215, speedKmh: 36, category: "C" },
  { id: "22", name: "Rider Twenty-two", gapS: 5.3, powerW: 212, wkg: 3.5, hr: 165, ftpW: 224, speedKmh: 36, category: "C" },
);
/** Around the sprinter: three riders 4 s up the road, two on the wheel, nobody over the limit. */
export const FRESH_GROUP = ridersAround(
  { id: "31", name: "Rider Thirty-one", gapS: 4.4, powerW: 311, wkg: 3.9, hr: 158, ftpW: 334, speedKmh: 45, category: "B" },
  { id: "32", name: "Rider Thirty-two", gapS: 4, powerW: 288, wkg: 3.7, hr: 161, ftpW: 306, speedKmh: 45, category: "B" },
  { id: "33", name: "Rider Thirty-three", gapS: 3.6, powerW: 322, wkg: 3.6, hr: 152, ftpW: 341, speedKmh: 45, category: "B" },
  { id: "34", name: "Rider Thirty-four", gapS: 0.3, powerW: 281, wkg: 3.4, hr: 149, ftpW: 312, speedKmh: 44, category: "B" },
  { id: "35", name: "Rider Thirty-five", gapS: -0.6, powerW: 274, wkg: 3.3, hr: 155, ftpW: 300, speedKmh: 44, category: "C" },
);
/** A group 10 s ahead of the beginner. */
export const BEGINNERS_AHEAD = ridersAround(
  { id: "41", name: "Rider Forty-one", gapS: 10, powerW: 168, wkg: 2.3, hr: 157, ftpW: 190, speedKmh: 31, category: "D" },
  { id: "42", name: "Rider Forty-two", gapS: 11, powerW: 175, wkg: 2.2, hr: 162, ftpW: 194, speedKmh: 31, category: "D" },
);
/** The rider just in front of the beginner, weaker and over the limit. */
export const FADING_RIDER = ridersAround({ id: "51", name: "Rider Fifty-one", gapS: 3, powerW: 119, wkg: 1.4, hr: 183, ftpW: 104, category: "D" });
/** A rider ahead who shares no power: only the gap and a heart rate. */
export const UNKNOWN_RIDER = ridersAround({ id: "61", name: "Rider Sixty-one", gapS: 7, hr: 156 });
