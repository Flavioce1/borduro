import { describe, expect, it } from "vitest";
import { courseBrief, rideBriefEndM } from "../src/race/brief";
import { buildCourse, type AltitudeTrack, type CourseProfile, type RouteKey } from "../src/race/course";
import { finishAltitude, FINISH_ROUTE_M, LEADIN_M, LOOP_M, loopRideAltitude } from "./fixtures/syntheticCourse";

function track(altitude: (m: number) => number, toM: number): AltitudeTrack {
  const altM: number[] = [];
  for (let d = 0; d <= toM; d += 20) altM.push(altitude(d));
  return { fromM: 0, stepM: 20, altM };
}
const loopRoute: RouteKey = { name: "Test Loop", routeM: LOOP_M, leadinM: LEADIN_M };
const loop = buildCourse({ route: loopRoute }, [{ route: loopRoute, track: track((d) => loopRideAltitude(d), LEADIN_M + LOOP_M) }]) as CourseProfile;
const hillRoute: RouteKey = { name: "Hill Out", routeM: FINISH_ROUTE_M, leadinM: 0 };
const hill = buildCourse({ route: hillRoute }, [{ route: hillRoute, track: track(finishAltitude, FINISH_ROUTE_M) }]) as CourseProfile;

describe("courseBrief", () => {
  it("counts the climbs of a race over two laps of a loop", () => {
    expect(courseBrief(loop, LEADIN_M + 2 * LOOP_M)).toEqual({ km: 21, climbs: 2, knownKm: 21 });
  });

  it("says when the finish rises", () => {
    expect(courseBrief(hill, FINISH_ROUTE_M)).toEqual({ km: 12, climbs: 1, finishClimb: { lengthKm: 2, gradePct: 4 }, knownKm: 12 });
    // The distance filled in is rounded to 100 m: it can end a little past the known road.
    expect(courseBrief(hill, FINISH_ROUTE_M + 40)).toEqual({ km: 12, climbs: 1, finishClimb: { lengthKm: 2, gradePct: 4 }, knownKm: 12 });
  });

  it("describes one lap in a ride", () => {
    expect(courseBrief(loop, rideBriefEndM(loop))).toMatchObject({ km: 11, climbs: 1 });
  });

  it("says how far the profile is known, and nothing when the start is unknown or the passes disagree", () => {
    expect(courseBrief(hill, 15_000)).toMatchObject({ km: 15, knownKm: 12 });
    expect(courseBrief(hill, 15_000)?.finishClimb).toBeUndefined();
    const unknownStart = buildCourse({ route: { ...loopRoute, leadinM: 3000 } }, [{ route: loopRoute, track: track((d) => loopRideAltitude(d), LEADIN_M + LOOP_M) }]) as CourseProfile;
    expect(courseBrief(unknownStart, 20_000)).toBeUndefined();
    expect(courseBrief({ ...loop, confidence: "low" }, 20_000)).toBeUndefined();
  });
});
