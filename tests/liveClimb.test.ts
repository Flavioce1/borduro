import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RaceEngine } from "../app/renderer/src/race/engine";
import { expectFinishAtTheLine, HUD_TOLERANCE_M, LiveRace, MAX_STEP_M, MODEL, RIDER } from "./fixtures/liveRace";
import type { SimRoute } from "./fixtures/liveZwift";
import { lengthOf, relief, type Stretch } from "./fixtures/relief";

/**
 * A race that ends at the top of a long climb, against the simulated Zwift (tests/fixtures/liveZwift.ts): the flat says
 * nothing of the time left, a kilometre takes five minutes, and the game's file is 40 seconds late whatever the speed.
 */

vi.mock("../app/renderer/src/ble/sensors", () => import("./fixtures/sensorLinks"));

vi.setConfig({ testTimeout: 30_000 });

let live: LiveRace;
beforeEach(() => {
  live = new LiveRace(new Date(2026, 2, 14, 18, 0, 0).getTime());
});
afterEach(() => live.close());

const LEADIN_M = 1000;

/** A route that ends at a summit, where the road goes down again. The game can put its finish past the length it logs. */
function summitRoute(road: readonly Stretch[], pastM = 0): SimRoute & { altitude: (rideM: number) => number } {
  const finishM = lengthOf(road);
  return {
    name: "Made-up Alp", leadinM: LEADIN_M, routeM: finishM - pastM - LEADIN_M, firstFinishM: finishM, checkpoints: 60,
    altitude: relief([...road, [3000, -4]]),
  };
}

/** Follows the race each second: distance to go, and the alerts with where the rider was. */
function follow() {
  const { seen, each } = live.follow();
  const said: { rule: string; text: string; toGoM: number }[] = [];
  const worst = { m: 0 };
  const look = () => {
    each();
    const toGoM = live.zwift.toGoM();
    if (toGoM > 0 && Number.isFinite(live.remainingM)) worst.m = Math.max(worst.m, live.errorM());
    for (const a of live.engine?.alerts.slice(said.length) ?? []) said.push({ rule: a.rule, text: a.text, toGoM });
  };
  return { seen, said, worst, look };
}

/** A heart rate that follows the power by half a minute and drifts up by 10 beats an hour. */
function heart(): (watts: number) => number {
  let bpm = 95;
  let s = 0;
  return (watts) => {
    const target = 95 + (73 * watts) / MODEL.cp + (10 * s++) / 3600;
    return (bpm += (target - bpm) / 35);
  };
}

describe("a finish at the top of a long climb", () => {
  it("tells the climb, the time and the power to the line on a road ridden once", async () => {
    // A false flat, then the plain up to the foot.
    const approach: Stretch[] = [[1000, 0], [700, 1.5], [1800, 0.1]];
    const climb: Stretch[] = [[2000, 5], [1000, 7], [300, 13], [1500, 6], [1200, 5.5], [200, 15], [1500, 6], [300, 12], [1700, 5.5], [900, 7]];
    const footM = lengthOf(approach);
    const climbM = lengthOf(climb);
    // Real routes have it up to 184 m off.
    const route = summitRoute([...approach, ...climb], 30);
    await live.ready(route);
    // The first ride went on down the other side.
    await live.rideOnce(route);
    await live.wait(300);
    live.zwift.chooseRoute(route, live.nowMs);
    await live.wait(10);

    live.physics = true;
    live.heart = heart();
    const engine = live.start(LEADIN_M + route.routeM, undefined, { rider: RIDER });
    live.zwift.startRide(live.nowMs);
    const { seen, said, worst, look } = follow();
    // Near CP all the way up, with an attack of a minute every four, and everything in the last 500 m.
    const power = () => {
      const s = engine.elapsedS();
      if (s < 60) return 380;
      if (live.zwift.distanceM < footM) return 215;
      return live.zwift.toGoM() < 500 ? 330 : s % 240 < 60 ? 300 : 235;
    };
    const predictions: { atMs: number; seconds: number; text: string }[] = [];
    for (const m of [footM + 200, footM + climbM / 2, footM + climbM - 1500]) {
      await live.ride(() => live.zwift.distanceM > m, look, power);
      // The rider hears the watts alone: the time they are worked out for is in the facts.
      const answer = engine["prepare"]("what power can I hold to the finish?", live.nowMs, undefined);
      if (answer.kind !== "ready" || answer.request.kind !== "hold") throw new Error("Not an answer on a power to hold.");
      predictions.push({ atMs: live.nowMs, seconds: answer.request.facts.durationS ?? NaN, text: answer.quickText });
      expect((await engine.ask("what's ahead?")).quickText).toContain(`On a climb: ${Math.round((footM + climbM - m) / 100) / 10} km`);
    }
    await live.ride(live.untilToGo(0), look, power);
    await live.ride(() => live.zwift.distanceM > footM + climbM + 100, look, () => 100);

    expect(worst.m).toBeLessThan(HUD_TOLERANCE_M);
    expect(seen.maxStepM).toBeLessThan(MAX_STEP_M);
    expectFinishAtTheLine(seen);
    // At the foot, 40 minutes, when the speed on the flat promises less than 20.
    for (const { atMs, seconds, text } of predictions) {
      const tookS = ((seen.crossedMs as number) - atMs) / 1000;
      expect(Math.abs(seconds - tookS) / tookS, `${text} It took ${Math.round(tookS)} s.`).toBeLessThan(0.1);
    }

    // One attack in two empties a level of the reserve; the heart rate, high for three quarters of an hour, is no news.
    expect(said.map((a) => a.rule).filter((rule) => !rule.startsWith("reserve"))).toEqual(["climb-ahead", "to-go-5km", "to-go-2km", "to-go-1km"]);
    expect(said.length).toBeLessThanOrEqual(8);
    // The whole climb, at its foot: not the bump before it, nor the 10 km that the answers look at.
    expect(said[0]?.text).toMatch(/^Climb in (750|800) m: 10\.[5-7] km at 6\.[3-5]%\. You can hold 25\d W to the line\.$/);
    expect(Math.abs((said[0]?.toGoM ?? 0) - climbM - 800)).toBeLessThan(100);
    for (const a of said.filter((x) => x.rule.startsWith("to-go"))) expect(Math.abs(Number.parseFloat(a.text) * 1000 - a.toGoM), a.text).toBeLessThan(HUD_TOLERANCE_M);

    const { road, trace } = await live.finish();
    expect(Math.abs((road?.distanceM ?? 0) - (footM + climbM))).toBeLessThan(HUD_TOLERANCE_M);
    // The profile stops at the route's length, 30 m before the line: one point in 161.
    expect(road?.altM?.slice(0, -1)).not.toContain(null);
    expect(road?.altM?.at(-2)).toBeGreaterThan(route.altitude(footM + climbM) - 10);
    expect(trace?.power.length).toBeGreaterThan(45 * 12);
  });

  it("keeps the distance right at walking pace on a road never ridden before, then keeps its summit", async () => {
    const road: Stretch[] = [[2500, 0], [500, 6], [500, 12], [300, 15], [700, 8], [300, 15], [700, 9]];
    const route = summitRoute(road);
    const finishM = lengthOf(road);
    await live.ready(route);
    live.physics = true;
    live.heart = heart();
    const engine: RaceEngine = live.start(LEADIN_M + route.routeM, undefined, { rider: RIDER });
    live.zwift.startRide(live.nowMs);
    const { seen, said, worst, look } = follow();
    let slowestKmh = Infinity;
    const steady = () => 150;
    await live.ride(live.untilToGo(0), () => {
      look();
      if (live.zwift.distanceM > 2500) slowestKmh = Math.min(slowestKmh, live.zwift.lastSample?.speedKmh ?? Infinity);
    }, steady);
    // The game's file tells the last metres of the climb within 40 s.
    let after = 0;
    await live.ride(() => ++after > 45, look, () => 100);

    expect(slowestKmh).toBeLessThan(5);
    expect(engine.elapsedS()).toBeGreaterThan(25 * 60);
    expect(worst.m).toBeLessThan(HUD_TOLERANCE_M);
    expect(seen.maxStepM).toBeLessThan(MAX_STEP_M);
    expectFinishAtTheLine(seen);
    // 150 W up a wall empties nothing and strains no heart: only the kilometres are said.
    expect(said.map((a) => a.rule)).toEqual(["to-go-5km", "to-go-2km", "to-go-1km"]);
    for (const a of said) expect(Math.abs(Number.parseFloat(a.text) * 1000 - a.toGoM), a.text).toBeLessThan(HUD_TOLERANCE_M);

    const saved = await live.finish();
    expect(Math.abs((saved.road?.distanceM ?? 0) - finishM)).toBeLessThan(HUD_TOLERANCE_M);
    expect(saved.road?.altM).not.toContain(null);
    expect(saved.road?.altM?.at(-1)).toBeGreaterThan(route.altitude(finishM) - 5);
  });
});
