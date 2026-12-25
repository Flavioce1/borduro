import { describe, expect, it } from "vitest";
import {
  altitudeAt,
  altitudesBetween,
  buildCourse,
  covers,
  knownShare,
  lapPasses,
  sameRoute,
  smoothAltitude,
  trackAt,
  trackFromSamples,
  type AltitudeTrack,
  type RouteKey,
} from "../src/race/course";
import type { Sample } from "../src/types";
import { LEADIN_M, LOOP_M, loopAltitude, loopRideAltitude, rideOnRoad } from "./fixtures/syntheticCourse";

const route = (over: Partial<RouteKey> = {}): RouteKey => ({ name: "Test Loop", worldId: 1, routeM: LOOP_M, leadinM: LEADIN_M, ...over });

/** A track straight from an altitude function, without going through samples. */
function track(altitude: (m: number) => number, toM: number, fromM = 0): AltitudeTrack {
  const altM: number[] = [];
  for (let d = fromM; d <= toM; d += 20) altM.push(altitude(d));
  return { fromM, stepM: 20, altM };
}

describe("altitude tracks", () => {
  it("interpolates and refuses outside the track or next to an unknown point", () => {
    const t: AltitudeTrack = { fromM: 100, stepM: 20, altM: [10, 12, Number.NaN, 20] };
    expect(trackAt(t, 100)).toBe(10);
    expect(trackAt(t, 110)).toBe(11);
    expect(trackAt(t, 120)).toBe(12);
    expect(trackAt(t, 130)).toBeUndefined();
    expect(trackAt(t, 160)).toBe(20);
    expect(trackAt(t, 99)).toBeUndefined();
    expect(trackAt(t, 161)).toBeUndefined();
  });

  it("smooths the file's altitude steps with a centered moving average", () => {
    const steps = [0, 0, 0, 1, 1, 1, 2, 2, 2];
    const smooth = smoothAltitude(steps, 20, 40);
    expect(smooth[0]).toBeCloseTo(0);
    expect(smooth[4]).toBeCloseTo(1);
    expect(smooth[2]).toBeCloseTo(1 / 3);
    // A flat line stays flat, ends included.
    expect(smoothAltitude([5, 5, 5, 5], 20, 100)).toEqual([5, 5, 5, 5]);
  });

  it("resamples a ride on a 20 m grid and stops at a hole in the file", () => {
    const samples = rideOnRoad((d) => loopRideAltitude(d), { distanceM: 6000 });
    const t = trackFromSamples(samples);
    if (!t) throw new Error("no track");
    expect(t.stepM).toBe(20);
    expect(t.fromM).toBe(0);
    // The FIT rounding (0.2 m) is smoothed out: on the climb the track is within a few decimetres of the road.
    for (const d of [3500, 4000, 4400]) expect(trackAt(t, LEADIN_M + d)).toBeCloseTo(loopAltitude(d), 0);
    const holed: Sample[] = [...samples.slice(0, 100), ...samples.slice(200).map((s) => ({ ...s, distanceM: (s.distanceM ?? 0) + 1000 }))];
    const cut = trackFromSamples(holed);
    expect((cut?.altM.length ?? 0) * 20).toBeLessThan((samples[100]?.distanceM ?? 0) + 40);
  });

  it("skips samples without altitude and distance going backwards", () => {
    const samples: Sample[] = [
      { t: 0, power: 200, distanceM: 0, altitudeM: 10 },
      { t: 1, power: 200, distanceM: 10 },
      { t: 2, power: 200, distanceM: 20, altitudeM: 10 },
      { t: 3, power: 200, distanceM: 15, altitudeM: 99 },
      { t: 4, power: 200, distanceM: 40, altitudeM: 10 },
    ];
    expect(trackFromSamples(samples)?.altM).toEqual([10, 10, 10]);
    // A file that starts a few metres in still covers the start.
    const late = samples.map((s) => ({ ...s, distanceM: (s.distanceM ?? 0) + 6 }));
    expect(trackFromSamples(late)?.fromM).toBe(0);
  });
});

describe("routes", () => {
  it("matches the same route by name, world and length, whatever the lead-in", () => {
    expect(sameRoute(route(), route({ name: "  test   loop ", leadinM: 300 }))).toBe(true);
    expect(sameRoute(route(), route({ routeM: LOOP_M + 40 }))).toBe(true);
    expect(sameRoute(route(), route({ routeM: LOOP_M + 200 }))).toBe(false);
    expect(sameRoute(route(), route({ worldId: 2 }))).toBe(false);
    expect(sameRoute(route(), route({ worldId: undefined }))).toBe(true);
    expect(sameRoute(route(), route({ name: "Other Loop" }))).toBe(false);
    expect(sameRoute(route({ name: "" }), route({ name: "" }))).toBe(false);
  });

  it("cuts a ride into laps after its lead-in", () => {
    const t = track((d) => loopRideAltitude(d), LEADIN_M + 2.5 * LOOP_M);
    const laps = lapPasses(t, LEADIN_M, LOOP_M);
    expect(laps).toHaveLength(3);
    expect(laps[0]?.fromM).toBe(0);
    expect(trackAt(laps[1] as AltitudeTrack, 4000)).toBeCloseTo(loopAltitude(4000));
    // The third lap is half ridden.
    expect(trackAt(laps[2] as AltitudeTrack, 5000)).toBeCloseTo(85);
    expect(trackAt(laps[2] as AltitudeTrack, 5100)).toBeUndefined();
  });
});

describe("buildCourse", () => {
  const pastFull = { route: route(), track: track((d) => loopRideAltitude(d), LEADIN_M + 2 * LOOP_M) };

  it("knows nothing without a ride on the route", () => {
    expect(buildCourse({ route: route() }, [])).toBeUndefined();
    expect(buildCourse({ route: route() }, [{ ...pastFull, route: route({ name: "Elsewhere" }) }])).toBeUndefined();
  });

  it("builds the loop from an earlier ride, with its lead-in, chaining laps", () => {
    const c = buildCourse({ route: route() }, [pastFull]);
    if (!c) throw new Error("no course");
    expect(c.loop).toBe(true);
    expect(c.passes).toBe(2);
    expect(c.rides).toBe(1);
    // Not checked against this ride yet: medium, usable.
    expect(c.confidence).toBe("medium");
    expect(altitudeAt(c, 500)).toBeCloseTo(7.5);
    expect(altitudeAt(c, LEADIN_M + 4000)).toBeCloseTo(60);
    // Lap 5, beyond anything ridden: the loop repeats.
    expect(altitudeAt(c, LEADIN_M + 4 * LOOP_M + 4000)).toBeCloseTo(60);
    expect(altitudeAt(c, LEADIN_M + LOOP_M - 5)).toBeCloseTo(10);
    expect(covers(c, 0, LEADIN_M + 3 * LOOP_M)).toBe(true);
  });

  it("does not know a lead-in nobody rode", () => {
    const c = buildCourse({ route: route({ leadinM: 2500 }) }, [pastFull]);
    if (!c) throw new Error("no course");
    expect(c.leadin).toBeUndefined();
    expect(altitudeAt(c, 1000)).toBeUndefined();
    expect(altitudeAt(c, 2500 + 4000)).toBeCloseTo(60);
    expect(knownShare(c, 0, 2500 + 4000)).toBe(0);
    expect(covers(c, 0, 2500 + 4000)).toBe(false);
  });

  it("is high with this ride's own laps, and checks an earlier ride against them", () => {
    const own = track((d) => loopRideAltitude(d), LEADIN_M + 5000);
    const c = buildCourse({ route: route(), track: own }, [pastFull]);
    if (!c) throw new Error("no course");
    expect(c.confidence).toBe("high");
    expect(c.rides).toBe(2);
    expect(c.checkedM).toBeGreaterThanOrEqual(4000);
    expect(c.spreadM).toBeLessThan(0.5);
  });

  it("realigns an earlier ride whose lead-in was logged differently", () => {
    // The earlier ride's road is 200 m later than its logged lead-in says.
    const shifted = { route: route(), track: track((d) => loopRideAltitude(d - 200), LEADIN_M + 200 + 2 * LOOP_M) };
    const own = track((d) => loopRideAltitude(d), LEADIN_M + 5000);
    const c = buildCourse({ route: route(), track: own }, [shifted]);
    if (!c) throw new Error("no course");
    expect(c.confidence).toBe("high");
    expect(altitudeAt(c, LEADIN_M + 8000)).toBeCloseTo(10);
    expect(altitudeAt(c, LEADIN_M + 4000)).toBeCloseTo(60, 0);
  });

  it("leaves out an earlier ride whose altitude is another road", () => {
    const other = { route: route(), track: track((d) => 10 + 30 * Math.sin(d / 700), LEADIN_M + 2 * LOOP_M) };
    const own = track((d) => loopRideAltitude(d), LEADIN_M + 5000);
    const c = buildCourse({ route: route(), track: own }, [other]);
    if (!c) throw new Error("no course");
    expect(c.rides).toBe(1);
    // Only half a lap known: not a loop, and the rest is unknown.
    expect(c.loop).toBe(false);
    expect(altitudeAt(c, LEADIN_M + 8000)).toBeUndefined();
  });

  it("flags laps that disagree as low (a road that changes between laps), and a low profile covers nothing", () => {
    const changing = (d: number) => loopRideAltitude(d) + (d > LEADIN_M + LOOP_M + 3000 ? 25 : 0);
    const c = buildCourse({ route: route(), track: track(changing, LEADIN_M + 2 * LOOP_M) }, []);
    if (!c) throw new Error("no course");
    expect(c.confidence).toBe("low");
    expect(covers(c, 0, LEADIN_M + 5000)).toBe(false);
  });

  it("stops at the end of a point-to-point route", () => {
    const p2p = route({ name: "Out", routeM: 5000, leadinM: 0 });
    const c = buildCourse({ route: p2p }, [{ route: p2p, track: track((d) => d / 100, 5000) }]);
    if (!c) throw new Error("no course");
    expect(c.loop).toBe(false);
    expect(altitudeAt(c, 4990)).toBeCloseTo(49.9);
    expect(altitudeAt(c, 5000)).toBeCloseTo(50);
    expect(altitudeAt(c, 5200)).toBeUndefined();
    expect(altitudesBetween(c, 4900, 5400).altM).toHaveLength(6);
  });

  it("keeps the profile of a point-to-point route when a ride went on past its end", () => {
    // Up to 50 m high at the finish, then 300 m on the flat: not a second lap from the bottom.
    const p2p = route({ name: "Out", routeM: 5000, leadinM: 0 });
    const road = (d: number) => Math.min(d, 5000) / 100;
    const c = buildCourse({ route: p2p }, [{ route: p2p, track: track(road, 5300) }]);
    if (!c) throw new Error("no course");
    expect(c).toMatchObject({ confidence: "medium", passes: 1, loop: false });
    expect(altitudeAt(c, 100)).toBeCloseTo(1);
    expect(covers(c, 0, 5000)).toBe(true);
    // The same on the ride under way, once past the line.
    const own = buildCourse({ route: p2p, track: track(road, 5300) }, []);
    expect(own).toMatchObject({ confidence: "high", passes: 1 });
  });

  it("holds the last known altitude when the ride stopped just short of the line", () => {
    const p2p = route({ name: "Out", routeM: 5000, leadinM: 0 });
    const short: AltitudeTrack = { fromM: 0, stepM: 20, altM: track((d) => d / 100, 4980).altM };
    const c = buildCourse({ route: p2p }, [{ route: p2p, track: short }]);
    if (!c) throw new Error("no course");
    expect(altitudeAt(c, 4995)).toBeCloseTo(49.8);
    expect(covers(c, 4000, 4995)).toBe(true);
  });

  it("builds from smoothed ride files with FIT rounding and a little noise", () => {
    const past = trackFromSamples(rideOnRoad((d) => loopRideAltitude(d), { distanceM: LEADIN_M + LOOP_M + 100, noiseM: 0.4, seed: 5 }));
    const now = trackFromSamples(rideOnRoad((d) => loopRideAltitude(d), { distanceM: LEADIN_M + 4800, seed: 9 }));
    if (!past || !now) throw new Error("no track");
    const c = buildCourse({ route: route(), track: now }, [{ route: route(), track: past }]);
    if (!c) throw new Error("no course");
    expect(c.confidence).toBe("high");
    expect(c.loop).toBe(true);
    for (const r of [1000, 3500, 4200, 5800, 9000]) expect(altitudeAt(c, LEADIN_M + r)).toBeCloseTo(loopAltitude(r), 0);
  });
});
