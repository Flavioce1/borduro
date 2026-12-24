import type { RiderFacts } from "../coach/rider";
import type { CriticalPowerModel } from "../engine/criticalPower";
import { DEFAULT_RIDE_PARAMS, VirtualRide, type RideParams } from "../game/virtualSpeed";
import { altitudeAt, buildCourse, trackFromSamples, type CourseProfile } from "../race/course";
import type { RoadModel } from "../race/timeToFinish";
import type { Sample } from "../types";

/**
 * The demo offered in the app: a made-up rider in a made-up race of a few minutes, for someone who discovers Borduro
 * without a home trainer, a game or an AI key.
 *
 * Only the rider's legs and the road are invented. Everything the coach says about them comes from the same engine as
 * in a real race, in real time. No real ride is read, and the app saves nothing of it (see RaceSource "demo").
 */

export interface DemoRace {
  /** Name shown where a real race names its source. */
  name: string;
  distanceM: number;
  model: CriticalPowerModel;
  rider: RiderFacts;
  weightKg: number;
  course: CourseProfile;
  road: RoadModel;
  /** One sample per second, until a few seconds past the finish line. */
  samples: Sample[];
}

const DISTANCE_M = 4600;
/** The ride goes on this long past the line, so that the finish shows before the review. */
const AFTER_FINISH_S = 6;
/** Road drawn past the finish. */
const ROAD_M = DISTANCE_M + 400;
const START_SPEED_MS = 9;

const MODEL: CriticalPowerModel = { cp: 250, wPrime: 18_000 };
const WEIGHT_KG = 70;
const PARAMS: RideParams = { ...DEFAULT_RIDE_PARAMS, riderKg: WEIGHT_KG };

/** What the rider would have in the profile; the figures agree with MODEL. */
const RIDER: RiderFacts = {
  cpW: MODEL.cp,
  wPrimeKJ: MODEL.wPrime / 1000,
  weightKg: WEIGHT_KG,
  best5sW: 910,
  best1minW: 500,
  best5minW: 310,
  best20minW: 265,
  profileRides: 24,
  newestRideDays: 2,
  weekRides: 3,
  weekHours: 4,
  weekKm: 120,
  monthHours: 17,
  monthKm: 510,
  daysSinceHard: 4,
  form: "normal",
  hrAtCp: 168,
  maxHrSeen: 189,
};

/** The road as [metres from the start, altitude]: flat, a climb of 700 m, a descent, a flat finish. */
const ROAD: readonly (readonly [number, number])[] = [
  [0, 20],
  [1500, 22],
  [2200, 64],
  [2400, 65],
  [3200, 33],
  [ROAD_M, 31],
];

/** The rider's power as [until this distance, watts]: an early surge, the climb over critical power, recovery, a sprint. */
const EFFORT: readonly (readonly [number, number])[] = [
  [250, 285],
  [650, 235],
  [850, 390],
  [1500, 240],
  [2200, 345],
  [2400, 270],
  [3200, 150],
  [3900, 262],
  [4200, 275],
  [DISTANCE_M, 370],
  [Infinity, 130],
];

const lineAt = (distanceM: number): number => {
  const next = Math.max(1, ROAD.findIndex(([m]) => m >= distanceM));
  const [m0, a0] = ROAD[next - 1] as readonly [number, number];
  const [m1, a1] = ROAD[next] as readonly [number, number];
  return a0 + ((a1 - a0) * (distanceM - m0)) / (m1 - m0);
};

/** Noise between -1 and 1, the same on every run. */
function noise(): () => number {
  let seed = 20261224;
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };
}

function demoCourse(): CourseProfile {
  const road: Sample[] = [];
  for (let m = 0; m <= ROAD_M; m += 10) road.push({ t: m, power: 0, distanceM: m, altitudeM: lineAt(m) });
  const route = { name: "Borduro demo", routeM: ROAD_M, leadinM: 0 };
  const track = trackFromSamples(road);
  const course = track && buildCourse({ route }, [{ route, track }]);
  if (!course) throw new Error("The demo road is not usable.");
  return course;
}

function demoSamples(course: CourseProfile): Sample[] {
  const random = noise();
  const ride = new VirtualRide(PARAMS);
  ride.speedMs = START_SPEED_MS;
  const samples: Sample[] = [];
  let power = 230;
  let hr = 138;
  let finishT: number | undefined;
  for (let t = 0; finishT === undefined || t <= finishT + AFTER_FINISH_S; t++) {
    const target = (EFFORT.find(([untilM]) => ride.distanceM < untilM) as readonly [number, number])[1];
    // Legs take a few seconds to change effort, and are never perfectly steady; the heart follows slowly.
    power += (target - power) * 0.35 + random() * 9;
    hr += (Math.min(188, 92 + power * 0.3) - hr) * 0.025;
    const altitudeM = altitudeAt(course, Math.min(ride.distanceM, ROAD_M));
    samples.push({
      t,
      power: Math.round(power),
      hr: Math.round(hr),
      cadence: Math.round(80 + power / 30 + random()),
      speedKmh: Math.round(ride.speedMs * 36) / 10,
      distanceM: Math.round(ride.distanceM * 10) / 10,
      ...(altitudeM !== undefined && { altitudeM: Math.round(altitudeM * 10) / 10 }),
    });
    if (ride.distanceM >= DISTANCE_M) finishT ??= t;
    ride.step(power, gradeAt(course, ride.distanceM), 1);
  }
  return samples;
}

/** Grade under the rider, in percent, over 40 m of road; 0 where the road ends. */
function gradeAt(course: CourseProfile, distanceM: number): number {
  const from = altitudeAt(course, Math.max(0, distanceM - 20));
  const to = altitudeAt(course, distanceM + 20);
  return from === undefined || to === undefined ? 0 : ((to - from) / (distanceM < 20 ? distanceM + 20 : 40)) * 100;
}

/** The demo race. It is the same every time. */
export function demoRace(): DemoRace {
  const course = demoCourse();
  return {
    name: "Borduro demo",
    distanceM: DISTANCE_M,
    model: MODEL,
    rider: RIDER,
    weightKg: WEIGHT_KG,
    course,
    // The rider is alone and the speed comes from this very model: no ratio to fit.
    road: { params: PARAMS, speedRatio: 1 },
    samples: demoSamples(course),
  };
}
