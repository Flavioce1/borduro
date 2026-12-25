import { describe, expect, it } from "vitest";
import { buildCourse, trackFromSamples, type AltitudeTrack, type RouteKey } from "../src/race/course";
import { calibrateSpeed, courseSeconds, finishClock, maxPowerOnCourse, type RoadModel } from "../src/race/timeToFinish";
import { calibrationPoints, DEFAULT_RIDE_PARAMS, steadySpeedMs } from "../src/game/virtualSpeed";
import { decide } from "../src/coach/decide";
import { finishAltitude, FINISH_ROUTE_M, rideOnRoad } from "./fixtures/syntheticCourse";
import { GAME_PHYSICS } from "./fixtures/syntheticRide";

const MODEL = { cp: 250, wPrime: 20_000 };
const params = { ...DEFAULT_RIDE_PARAMS, riderKg: 72 };

function track(altitude: (m: number) => number, toM: number): AltitudeTrack {
  const altM: number[] = [];
  for (let d = 0; d <= toM; d += 20) altM.push(altitude(d));
  return { fromM: 0, stepM: 20, altM };
}

const route: RouteKey = { name: "Hill Out", routeM: FINISH_ROUTE_M, leadinM: 0 };
const course = buildCourse({ route }, [{ route, track: track(finishAltitude, FINISH_ROUTE_M) }]);
if (!course) throw new Error("no course");
const flatRoute: RouteKey = { name: "Flat", routeM: FINISH_ROUTE_M, leadinM: 0 };
const flat = buildCourse({ route: flatRoute }, [{ route: flatRoute, track: track(() => 50, FINISH_ROUTE_M) }]);
if (!flat) throw new Error("no course");

describe("time on the course", () => {
  const road: RoadModel = { params, speedRatio: 1 };

  it("agrees with distance ÷ speed on the flat", () => {
    const v = steadySpeedMs(250, 0, params);
    expect(courseSeconds(flat, 4000, 9000, 250, road)).toBeCloseTo(5000 / v, 0);
  });

  it("takes longer than the flat speed says when the finish climbs", () => {
    const v = steadySpeedMs(250, 0, params);
    const onCourse = courseSeconds(course, 7000, FINISH_ROUTE_M, 250, road) as number;
    const naive = 5000 / v;
    expect(onCourse).toBeGreaterThan(naive * 1.2);
    // 3 km flat + 2 km at 4 %, each at its own steady speed.
    expect(onCourse).toBeCloseTo(3000 / v + 2000 / steadySpeedMs(250, 4, params), -1);
  });

  it("scales with the calibrated ratio", () => {
    const fast = courseSeconds(flat, 0, 5000, 250, { params, speedRatio: 1.25 }) as number;
    expect(fast).toBeCloseTo((courseSeconds(flat, 0, 5000, 250, road) as number) / 1.25, 3);
  });

  it("goes on at the last grade when the finish falls just past the known road", () => {
    // A finish shown to the nearest 100 m, or put by the game a little past the route's length.
    const known = courseSeconds(course, 7000, FINISH_ROUTE_M, 250, road) as number;
    for (const pastM of [40, 150]) {
      const s = courseSeconds(course, 7000, FINISH_ROUTE_M + pastM, 250, road) as number;
      expect(s - known).toBeCloseTo(pastM / steadySpeedMs(250, 4, params), 0);
    }
    // Close to the line as well, and nothing is made up once the rider is past the known road.
    expect(courseSeconds(course, FINISH_ROUTE_M - 100, FINISH_ROUTE_M + 40, 250, road)).toBeCloseTo(140 / steadySpeedMs(250, 4, params), 0);
    expect(courseSeconds(course, FINISH_ROUTE_M + 40, FINISH_ROUTE_M + 100, 250, road)).toBeUndefined();
  });

  it("is unknown where the profile is unknown", () => {
    expect(courseSeconds(course, 7000, FINISH_ROUTE_M + 500, 250, road)).toBeUndefined();
    expect(finishClock(course, 0, 5000, undefined)).toBeUndefined();
    expect(finishClock(undefined, 0, 5000, road)).toBeUndefined();
  });

  it("finds the highest power that lasts to the finish: P = CP + W′bal / time(P)", () => {
    const clock = finishClock(course, 7000, FINISH_ROUTE_M, road);
    if (!clock) throw new Error("no clock");
    const p = maxPowerOnCourse(MODEL, 10_000, clock);
    expect(p).toBeGreaterThan(MODEL.cp);
    expect(p).toBeCloseTo(MODEL.cp + 10_000 / clock(p), 0);
    expect(maxPowerOnCourse(MODEL, 0, clock)).toBe(MODEL.cp);
  });
});

describe("calibration against the game", () => {
  it("fits the game's speed over the model's on the ride so far", () => {
    // The game runs lighter drag than the app's model: it is faster, the ratio says by how much.
    const samples = rideOnRoad(finishAltitude, { distanceM: 9000, powerW: 240 });
    const fit = calibrateSpeed(calibrationPoints(samples), params);
    if (!fit) throw new Error("no fit");
    const expected = steadySpeedMs(240, 0, GAME_PHYSICS) / steadySpeedMs(240, 0, params);
    expect(fit.ratio).toBeCloseTo(expected, 1);
    expect(fit.seconds).toBeGreaterThan(180);
  });

  it("needs a few minutes of riding", () => {
    const samples = rideOnRoad(finishAltitude, { distanceM: 1500 });
    expect(calibrateSpeed(calibrationPoints(samples), params)).toBeUndefined();
  });

  it("predicts a climbing finish better than distance ÷ speed", () => {
    const samples = rideOnRoad(finishAltitude, { distanceM: FINISH_ROUTE_M, powerW: 240, seed: 11 });
    const at = samples.findIndex((s) => (s.distanceM ?? 0) >= 8000);
    const so = samples.slice(0, at + 1);
    const here = so[so.length - 1];
    if (!here) throw new Error();
    const actual = (samples[samples.length - 1]?.t ?? 0) - here.t;
    const fit = calibrateSpeed(calibrationPoints(so), params);
    if (!fit) throw new Error("no fit");
    const own = trackFromSamples(so);
    const c = buildCourse({ route, ...(own && { track: own }) }, [{ route, track: track(finishAltitude, FINISH_ROUTE_M) }]);
    if (!c) throw new Error("no course");
    const remaining = FINISH_ROUTE_M - (here.distanceM ?? 0);
    const naive = remaining / ((here.speedKmh ?? 0) / 3.6);
    const onCourse = courseSeconds(c, here.distanceM ?? 0, FINISH_ROUTE_M, 240, { params, speedRatio: fit.ratio }) as number;
    expect(naive).toBeLessThan(actual * 0.85);
    expect(Math.abs(onCourse - actual) / actual).toBeLessThan(0.05);
  });
});

describe("decide on a known road", () => {
  const road: RoadModel = { params, speedRatio: 1 };
  const s = { powerNow: 250, speedKmh: 40, distanceRemainingM: 5000, balanceJ: 12_000 };

  it("gives the same verdict as distance ÷ speed on the flat, at the same speed", () => {
    const clock = finishClock(flat, 7000, FINISH_ROUTE_M, road);
    if (!clock) throw new Error("no clock");
    const speedKmh = 5000 / clock(300) * 3.6;
    const bySpeed = decide(MODEL, { ...s, speedKmh }, 300);
    const byCourse = decide(MODEL, s, 300, clock);
    expect(byCourse.finishBasis).toBe("course");
    expect(bySpeed.finishBasis).toBe("speed");
    expect(byCourse.verdict).toBe(bySpeed.verdict);
  });

  it("is more careful when the finish climbs than the speed on the flat suggests", () => {
    const clock = finishClock(course, 7000, FINISH_ROUTE_M, road);
    if (!clock) throw new Error("no clock");
    const flatSpeed = steadySpeedMs(260, 0, params) * 3.6;
    const bySpeed = decide(MODEL, { ...s, speedKmh: flatSpeed }, 280);
    const byCourse = decide(MODEL, s, 280, clock);
    expect(byCourse.remainingS).toBeGreaterThan(bySpeed.remainingS);
    expect(byCourse.maxPowerToFinish).toBeLessThan(bySpeed.maxPowerToFinish);
  });
});
