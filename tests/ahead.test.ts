import { describe, expect, it } from "vitest";
import { detectFeatures, featuresAhead } from "../src/race/ahead";
import { buildCourse, type AltitudeTrack, type CourseProfile, type RouteKey } from "../src/race/course";
import { DEFAULT_RIDE_PARAMS } from "../src/game/virtualSpeed";
import { finishAltitude, FINISH_ROUTE_M, LEADIN_M, LOOP_M, loopRideAltitude } from "./fixtures/syntheticCourse";

function track(altitude: (m: number) => number, toM: number): AltitudeTrack {
  const altM: number[] = [];
  for (let d = 0; d <= toM; d += 20) altM.push(altitude(d));
  return { fromM: 0, stepM: 20, altM };
}
const series = (altitude: (m: number) => number, toM: number) => ({ fromM: 0, stepM: 20, altM: track(altitude, toM).altM });

const loopRoute: RouteKey = { name: "Test Loop", routeM: LOOP_M, leadinM: LEADIN_M };
const loop = buildCourse({ route: loopRoute }, [{ route: loopRoute, track: track((d) => loopRideAltitude(d), LEADIN_M + LOOP_M) }]) as CourseProfile;
const finishRoute: RouteKey = { name: "Hill Out", routeM: FINISH_ROUTE_M, leadinM: 0 };
const finish = buildCourse({ route: finishRoute }, [{ route: finishRoute, track: track(finishAltitude, FINISH_ROUTE_M) }]) as CourseProfile;
const road = { params: { ...DEFAULT_RIDE_PARAMS, riderKg: 72 }, speedRatio: 1.1 };

describe("detectFeatures", () => {
  it("finds the climb and the descent of the loop, with their length and grade", () => {
    const f = detectFeatures(series(loopRideAltitude, LEADIN_M + LOOP_M));
    expect(f.map((x) => x.kind)).toEqual(["climb", "descent"]);
    const [climb, descent] = f;
    expect(climb?.startM).toBeCloseTo(LEADIN_M + 3000, -2);
    expect(climb?.lengthM).toBeCloseTo(1500, -2);
    expect(climb?.gradePct).toBeCloseTo(5, 0);
    expect(descent?.gradePct).toBeCloseTo(-5, 0);
  });

  it("ignores bumps and a gentle drag, and keeps a climb whole across a short dip", () => {
    const bumps = (d: number) => 10 + 2 * Math.sin(d / 50);
    expect(detectFeatures(series(bumps, 5000))).toEqual([]);
    const drag = (d: number) => 10 + 0.01 * d; // 1 %: not a climb
    expect(detectFeatures(series(drag, 5000))).toEqual([]);
    const dip = (d: number) => (d < 1000 ? 0 : d < 2000 ? 0.05 * (d - 1000) : d < 2200 ? 50 - 0.02 * (d - 2000) : d < 3200 ? 46 + 0.05 * (d - 2200) : 96);
    const f = detectFeatures(series(dip, 4000));
    expect(f).toHaveLength(1);
    expect(f[0]?.gainM).toBeCloseTo(96, -1);
  });

  it("splits a climb at a long flat, not at a dip of 500 m", () => {
    // 700 m at 1.5 %, 3.5 km of plain, then 5 km at 7 %: the climb starts at its foot, not at the false flat.
    const mountain = (d: number) => (d < 1000 ? 0 : d < 1700 ? 0.015 * (d - 1000) : d < 5200 ? 10.5 : 10.5 + 0.07 * (Math.min(d, 10_200) - 5200));
    expect(detectFeatures(series(mountain, 10_600)).map((f) => [f.kind, f.startM, f.endM])).toEqual([["climb", 5200, 10_200]]);
    const steps = (d: number) => 0.06 * (Math.min(Math.max(d, 1000), 2000) - 1000) + 0.06 * (Math.min(Math.max(d, 4000), 5000) - 4000);
    expect(detectFeatures(series(steps, 6000)).map((f) => [f.startM, f.endM])).toEqual([[1000, 2000], [4000, 5000]]);
    // 100 m up, 20 m down over 500 m, 100 m up.
    const dip = (d: number) => (d < 2000 ? 0.05 * d : d < 2500 ? 100 - 0.04 * (d - 2000) : 80 + 0.05 * (d - 2500));
    expect(detectFeatures(series(dip, 4500)).map((f) => [f.startM, f.endM])).toEqual([[0, 4500]]);
  });

  it("leaves out a short or small rise", () => {
    const short = (d: number) => (d < 1000 ? 0 : d < 1200 ? 0.1 * (d - 1000) : 20);
    expect(detectFeatures(series(short, 3000))).toEqual([]);
  });
});

describe("featuresAhead", () => {
  it("lists what comes, in order, and the time each takes at a power", () => {
    const { features, knownToM } = featuresAhead(loop, LEADIN_M + 1000, 8000, { powerW: 250, road });
    expect(knownToM).toBe(LEADIN_M + 9000);
    expect(features.map((f) => f.kind)).toEqual(["climb", "descent"]);
    expect(features[0]?.inM).toBeCloseTo(2000, -2);
    expect(features[0]?.estS).toBeGreaterThan(200);
    expect(features[0]?.underway).toBe(false);
  });

  it("gives the rest of a climb the rider is on", () => {
    const { features } = featuresAhead(loop, LEADIN_M + 4000, 2000);
    const [climb] = features;
    expect(climb?.underway).toBe(true);
    expect(climb?.inM).toBe(0);
    expect(climb?.lengthM).toBeCloseTo(500, -2);
    expect(climb?.gradePct).toBeCloseTo(5, 0);
  });

  it("chains laps of a loop and stops at the finish", () => {
    const next = featuresAhead(loop, LEADIN_M + 7000, 10_000).features[0];
    expect(next?.startM).toBeCloseTo(LEADIN_M + LOOP_M + 3000, -2);
    expect(featuresAhead(loop, LEADIN_M + 7000, 10_000, { untilM: LEADIN_M + LOOP_M + 2000 }).features).toEqual([]);
  });

  it("knows nothing beyond the known road, and says so", () => {
    const { features, knownToM } = featuresAhead(finish, 11_000, 5000);
    expect(knownToM).toBe(FINISH_ROUTE_M);
    expect(features).toHaveLength(1);
    const unknownLeadin = buildCourse({ route: { ...loopRoute, leadinM: 3000 } }, [{ route: loopRoute, track: track((d) => loopRideAltitude(d), LEADIN_M + LOOP_M) }]) as CourseProfile;
    // Before the lap starts the road is unknown: what is known starts at the lap.
    expect(featuresAhead(unknownLeadin, 0, 1000)).toEqual({ features: [], knownToM: 0 });
  });
});
