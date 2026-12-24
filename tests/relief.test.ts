import { describe, expect, it } from "vitest";
import { buildCourse, type AltitudeTrack, type CourseProfile, type RouteKey } from "../src/race/course";
import { hasRelief, nextClimbIn, reliefLines, reliefWindow, type NextClimb } from "../src/race/relief";
import { finishAltitude, FINISH_ROUTE_M, LEADIN_M, LOOP_M, loopRideAltitude } from "./fixtures/syntheticCourse";

function track(altitude: (m: number) => number, toM: number): AltitudeTrack {
  const altM: number[] = [];
  for (let d = 0; d <= toM; d += 20) altM.push(altitude(d));
  return { fromM: 0, stepM: 20, altM };
}

const END_M = LEADIN_M + LOOP_M;
const route: RouteKey = { name: "Test Loop", routeM: LOOP_M, leadinM: LEADIN_M };
const past = (toM: number) => [{ route, track: track(loopRideAltitude, toM) }];
const loop = buildCourse({ route }, past(END_M)) as CourseProfile;
const own = (toM: number, earlier: ReturnType<typeof past> = []) => buildCourse({ route, track: track(loopRideAltitude, toM) }, earlier) as CourseProfile;
const race = (positionM: number, distanceM = END_M) => reliefWindow(loop, positionM, { distanceM, remainingM: distanceM - positionM });

describe("reliefWindow", () => {
  it("goes from the start of the race to its finish", () => {
    expect(race(3000)).toEqual({ fromM: 0, toM: END_M });
    // Joined 3 km into the ride, for 5 km.
    expect(reliefWindow(loop, 4000, { distanceM: 5000, remainingM: 4000 })).toEqual({ fromM: 3000, toM: 8000 });
  });

  it("follows the lap under way in a ride", () => {
    expect(reliefWindow(loop, 500)).toEqual({ fromM: 0, toM: END_M });
    expect(reliefWindow(loop, END_M + 10)).toEqual({ fromM: END_M, toM: END_M + LOOP_M });
  });
});

describe("hasRelief", () => {
  it("shows a route ridden before, from the start to the finish", () => {
    for (const m of [0, 5000, END_M - 10, END_M]) expect(hasRelief(loop, m, race(m))).toBe(true);
  });

  it("shows nothing all along the first lap of a route never ridden", () => {
    for (const m of [1500, 6000, END_M - 50]) expect(hasRelief(own(m), m, race(m))).toBe(false);
  });

  it("shows a new route from its second lap on", () => {
    const m = END_M + 1000;
    expect(hasRelief(own(m), m, race(m, END_M + LOOP_M))).toBe(true);
  });

  it("shows nothing when the passes disagree", () => {
    expect(hasRelief({ ...loop, confidence: "low" }, 2000, race(2000))).toBe(false);
  });

  it("stops where the earlier ride stopped, unless that is the finish", () => {
    const half = buildCourse({ route }, past(6000)) as CourseProfile;
    expect(hasRelief(half, 2000, race(2000))).toBe(true);
    expect(hasRelief(half, 5500, race(5500))).toBe(false);
    const short = buildCourse({ route }, past(END_M - 60)) as CourseProfile;
    expect(hasRelief(short, END_M - 200, race(END_M - 200))).toBe(true);
  });
});

describe("reliefLines", () => {
  it("draws the climb between the lowest and the highest point", () => {
    const [line, ...rest] = reliefLines(loop, race(0));
    expect(rest).toEqual([]);
    expect(line?.[0]?.x).toBe(0);
    expect(line?.at(-1)?.x).toBe(1);
    expect(Math.min(...(line ?? []).map((p) => p.y))).toBe(0);
    expect(Math.max(...(line ?? []).map((p) => p.y))).toBe(1);
  });

  it("keeps a small bump small", () => {
    const bump = buildCourse({ route: { ...route, leadinM: 0 } }, [{ route: { ...route, leadinM: 0 }, track: track((d) => (d > 4000 && d < 5000 ? 14 : 10), LOOP_M) }]) as CourseProfile;
    expect(Math.max(...reliefLines(bump, { fromM: 0, toM: LOOP_M }).flat().map((p) => p.y))).toBeCloseTo(0.1);
  });

  it("leaves a hole where nobody rode", () => {
    const half = buildCourse({ route }, past(6000)) as CourseProfile;
    const lines = reliefLines(half, race(0));
    expect(lines).toHaveLength(1);
    expect(lines[0]?.at(-1)?.x).toBeCloseTo(6000 / END_M, 1);
    expect(reliefLines(loop, { fromM: 0, toM: 0 })).toEqual([]);
  });
});

describe("nextClimbIn", () => {
  it("says how far, how long and how steep", () => {
    const climb = nextClimbIn(loop, 2000, race(2000)) as NextClimb;
    expect(climb.underway).toBe(false);
    expect(climb.inM).toBeCloseTo(2000, -2);
    expect(climb.lengthM).toBeCloseTo(1500, -2);
    expect(climb.gradePct).toBeCloseTo(5, 0);
  });

  it("counts what is left once on it", () => {
    const climb = nextClimbIn(loop, 5000, race(5000)) as NextClimb;
    expect(climb).toMatchObject({ underway: true, inM: 0, startM: 5000 });
    expect(climb.lengthM).toBeCloseTo(500, -2);
  });

  it("tells a road without climbs from a road it does not know", () => {
    expect(nextClimbIn(loop, 8000, race(8000))).toBe("none");
    const half = buildCourse({ route }, past(9000)) as CourseProfile;
    expect(nextClimbIn(half, 8000, race(8000))).toBeUndefined();
  });

  it("finds the climb to the finish", () => {
    const hill: RouteKey = { name: "Hill Out", routeM: FINISH_ROUTE_M, leadinM: 0 };
    const course = buildCourse({ route: hill }, [{ route: hill, track: track(finishAltitude, FINISH_ROUTE_M) }]) as CourseProfile;
    const window = reliefWindow(course, 1000, { distanceM: FINISH_ROUTE_M, remainingM: FINISH_ROUTE_M - 1000 });
    expect((nextClimbIn(course, 1000, window) as NextClimb).endM).toBeCloseTo(FINISH_ROUTE_M, -2);
  });
});
