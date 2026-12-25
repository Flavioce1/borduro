import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RaceEngine } from "../app/renderer/src/race/engine";
import { LiveRace, RIDER } from "./fixtures/liveRace";
import { PLAIN_LOOP, type SimRoute } from "./fixtures/liveZwift";

/** Rides in a group, replayed second by second against a simulated Zwift (see liveRace.test.ts). */

vi.mock("../app/renderer/src/ble/sensors", () => import("./fixtures/sensorLinks"));
vi.setConfig({ testTimeout: 30_000 });

let live: LiveRace;
beforeEach(() => {
  live = new LiveRace(new Date(2026, 2, 14, 18, 0, 0).getTime());
});
afterEach(() => live.close());

/** Another road of the same game, without the 5 % climb of the first one. */
const OTHER_WAY: SimRoute = { name: "Other Way", leadinM: 0, routeM: 14_000, firstFinishM: 14_000, checkpoints: 40, altitude: () => 20 };

describe("the route changed during the ride", () => {
  it("keeps the road of the first one up to there, and nothing of it beyond", async () => {
    live.physics = true;
    await live.ready(PLAIN_LOOP);
    live.start(0, undefined, { mode: "ride", rider: RIDER });
    live.zwift.startRide(live.nowMs);
    await live.ride(() => live.zwift.distanceM > 12_000);
    live.zwift.chooseRoute(OTHER_WAY, live.nowMs);
    await live.ride(() => live.zwift.distanceM > 16_000);
    expect((live.engine as RaceEngine).courseContext()).toBeUndefined();
    const { road } = await live.finish();
    expect(road?.route).toBe(PLAIN_LOOP.name);
    const altM = road?.altM ?? [];
    const lastKnownM = (altM.findLastIndex((alt) => alt !== null) / (altM.length - 1)) * (road?.distanceM ?? 0);
    // The game needs a minute on the other route to be believed.
    expect(lastKnownM).toBeGreaterThan(11_800);
    expect(lastKnownM).toBeLessThan(13_000);
  });

  it("does not give the ride the name of a route left early", async () => {
    live.physics = true;
    await live.ready(PLAIN_LOOP);
    live.start(0, undefined, { mode: "ride", rider: RIDER });
    live.zwift.startRide(live.nowMs);
    await live.ride(() => live.zwift.distanceM > 4000);
    live.zwift.chooseRoute(OTHER_WAY, live.nowMs);
    await live.ride(() => live.zwift.distanceM > 12_000);
    const { road } = await live.finish();
    expect(Math.abs((road?.distanceM ?? 0) - live.zwift.distanceM)).toBeLessThan(50);
    expect(road).not.toHaveProperty("route");
    expect(road).not.toHaveProperty("altM");
  });
});
