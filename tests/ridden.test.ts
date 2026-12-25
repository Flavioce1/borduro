import { describe, expect, it } from "vitest";
import type { CourseProfile } from "../src/race/course";
import { completeStretch, isRiddenRoad, RELIEF_POINTS, riddenRoad } from "../src/race/ridden";

/** 10 km that climb 1 m every 20 m, known up to `knownM`. */
const profile = (knownM: number, confidence: CourseProfile["confidence"] = "medium"): CourseProfile => ({
  route: { name: "Demo Hills", routeM: 10_000, leadinM: 0 },
  loop: false,
  lap: { fromM: 0, stepM: 20, altM: Array.from({ length: knownM / 20 + 1 }, (_, i) => i) },
  rides: 2,
  passes: 2,
  confidence,
} as CourseProfile);

describe("the road kept with a race", () => {
  it("runs from the start of the race to where the rider got", () => {
    const road = riddenRoad({ distanceM: 4000.4, route: "Demo Hills", profile: profile(10_000), fromM: 2000, toM: 6000 });
    expect(road).toMatchObject({ distanceM: 4000, route: "Demo Hills" });
    expect(road.altM).toHaveLength(RELIEF_POINTS);
    expect([road.altM?.[0], road.altM?.at(-1)]).toEqual([100, 300]);
    expect(isRiddenRoad(JSON.parse(JSON.stringify(road)))).toBe(true);
  });

  it("leaves unknown road blank, and the relief out when too little is known or the passes disagree", () => {
    const partly = riddenRoad({ distanceM: 10_000, profile: profile(8000), fromM: 0, toM: 10_000 });
    expect(partly.altM?.at(-1)).toBeNull();
    expect(partly).not.toHaveProperty("route");
    expect(riddenRoad({ distanceM: 10_000, profile: profile(4000), fromM: 0, toM: 10_000 })).toEqual({ distanceM: 10_000 });
    expect(riddenRoad({ distanceM: 10_000, profile: profile(10_000, "low"), fromM: 0, toM: 10_000 })).toEqual({ distanceM: 10_000 });
    expect(riddenRoad({ distanceM: 0, profile: profile(10_000), fromM: 0, toM: 0 })).toEqual({ distanceM: 0 });
  });

  it("is completed after the line by the same road only, and no more once its end is known", () => {
    const held = { distanceM: 10_000, route: "Demo Hills", profile: profile(9600), fromM: 0, toM: 10_000 };
    const later = { ...held, distanceM: 10_300, profile: profile(10_000), toM: 10_300 };
    const completed = completeStretch(held, later);
    expect(completed).toEqual({ ...held, profile: later.profile });
    expect(riddenRoad(completed).altM?.at(-1)).toBe(500);
    // Another route, another ride of the game, nothing any more: the road stays that of the race.
    for (const other of [{ ...later, route: "Elsewhere" }, { ...later, fromM: -200 }, undefined]) expect(completeStretch(held, other)).toBe(held);
    expect(completeStretch(completed, { ...later, profile: profile(10_000, "low") })).toBe(completed);
  });

  it("ends its relief where the rider took another route, and forgets a route left early", () => {
    const hills = { distanceM: 10_000, route: "Demo Hills", profile: profile(10_000), fromM: 0, toM: 10_000 };
    const road = riddenRoad({ ...hills, onRouteM: 7000 });
    expect(road).toMatchObject({ distanceM: 10_000, route: "Demo Hills" });
    const lastKnown = Math.floor(0.7 * (RELIEF_POINTS - 1));
    expect(road.altM?.[lastKnown]).toBeCloseTo(350, 0);
    expect(road.altM?.slice(lastKnown + 1).every((alt) => alt === null)).toBe(true);
    expect(riddenRoad({ ...hills, onRouteM: 4000 })).toEqual({ distanceM: 10_000 });
  });

  it("keeps a name it can read back", () => {
    expect(isRiddenRoad(riddenRoad({ distanceM: 10, route: "x".repeat(500) }))).toBe(true);
  });

  it("refuses a damaged one", () => {
    for (const bad of [null, "road", {}, { distanceM: -1 }, { distanceM: 5, route: 3 }, { distanceM: 5, altM: [1] }, { distanceM: 5, altM: [1, "2"] },
      { distanceM: 1e9 }, { distanceM: Number.NaN }, { distanceM: 5, altM: [1, 1e300] }, { distanceM: 5, route: "x".repeat(201) },
      { distanceM: 5, timeS: -1 }, { distanceM: 5, timeS: "60" }, { distanceM: 5, timeS: 1e9 }]) {
      expect(isRiddenRoad(bad)).toBe(false);
    }
  });
});
