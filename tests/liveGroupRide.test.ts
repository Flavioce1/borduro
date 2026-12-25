import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RaceEngine } from "../app/renderer/src/race/engine";
import type { NearbyRider } from "../src/rivals/types";
import { HUD_TOLERANCE_M, LiveRace, RIDER } from "./fixtures/liveRace";
import { PLAIN_LOOP, type SimRoute } from "./fixtures/liveZwift";
import { sensorLinks } from "./fixtures/sensorLinks";
import { LOOP_M } from "./fixtures/syntheticCourse";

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

describe("a ride in a group, with its stops and its sprints", () => {
  /** Seconds into the game's ride: the group waits for its last riders, or sprints for fun. */
  const STOPS = [[913, 973], [1927, 2107], [2711, 2831]] as const;
  const SPRINTS = [[1500, 1520, 800], [1890, 1910, 850], [2950, 2965, 900]] as const;
  const END_S = 3240;
  /** The rider starts Borduro four minutes after the group has left. */
  const JOINED_S = 240;

  let startMs = 0;
  const atS = () => (live.nowMs - startMs) / 1000;
  const inStop = (marginS = 0) => STOPS.some(([from, to]) => atS() >= from && atS() < to + marginS);

  /** Chatting at 155 to 195 W, more on the climb of the loop, nothing at the stops. */
  function power(): number {
    if (inStop()) return 0;
    const sprint = SPRINTS.find(([from, to]) => atS() >= from && atS() < to);
    if (sprint) return sprint[2];
    const lapM = (live.zwift.distanceM - PLAIN_LOOP.leadinM) % LOOP_M;
    return lapM >= 3000 && lapM < 4500 ? 240 : 175 + 20 * Math.sin(atS() / 60);
  }

  async function join(start: () => void): Promise<RaceEngine> {
    live.physics = true;
    live.zwift.draft = 0.4;
    await live.ready(PLAIN_LOOP);
    startMs = live.nowMs;
    live.zwift.startRide(startMs);
    await live.ride(() => atS() >= JOINED_S, undefined, power);
    start();
    return live.engine as RaceEngine;
  }

  /** Nine riders around, who stop with the rider. */
  const riders = (): NearbyRider[] => [-9, -4, -2, -1, -0.5, 0.5, 1, 3, 8].map((gapS, i) => ({
    id: `r${i}`, name: `Rider ${i}`, gapS, powerW: inStop() ? 0 : 160 + 12 * i, wkg: inStop() ? 0 : 2.2 + 0.2 * i, hr: 130 + 3 * i, speedKmh: inStop() ? 0 : 36,
  }));

  it("leaves the rider alone at the stops, and makes up no finish", async () => {
    const engine = await join(() => live.start(0, { kind: "sensors", fromRideStart: true }, { mode: "ride", rider: RIDER }));
    const meter = sensorLinks.power;
    const said: { rule: string; atStop: boolean }[] = [];
    const reserve: Record<number, number> = {};
    const answers: string[] = [];
    let worstM = 0;
    let group = true;
    const ride = (untilS: number) => live.ride(() => atS() >= untilS, () => {
      if (inStop()) live.zwift.brake();
      // The power meter falls asleep a few seconds after the pedals stop, and wakes up with them.
      if (inStop() && STOPS.some(([from]) => atS() === from + 3)) delete sensorLinks.power;
      else if (!inStop() && meter) sensorLinks.power = meter;
      live.sauce({ nearby: group ? riders() : [], self: { distanceM: Math.round(live.zwift.distanceM) } });
      for (const a of engine.alerts.slice(said.length)) said.push({ rule: a.rule, atStop: inStop(60) });
      reserve[atS()] = engine.session.balancePercent;
      expect(engine.progress()).toBeUndefined();
      if (atS() % 60 === 0) worstM = Math.max(worstM, Math.abs((engine.doneM() ?? 0) - live.zwift.distanceM));
    }, power);
    const ask = async (...questions: string[]) => {
      for (const question of questions) answers.push((await engine.ask(question)).quickText);
    };

    await ride(STOPS[1][1] - 1);
    expect(live.zwift.lastSample?.speedKmh).toBe(0);
    await ask("what's ahead?", "can I attack?", "how far to the finish?", "how many watts can I hold to the finish?");
    expect(answers[0]).toMatch(/^Climb in [\d.]+ km: 1\.\d km at (4\.\d|5)%\.$/);
    expect(answers[1]).toMatch(/^(Yes|Partly): 263 W for/);
    expect(answers[2]).toMatch(/^I don't know your distance to go\./);
    expect([answers[0], answers[1], answers[3]].join(" ")).not.toMatch(/finish|to go|the line/i);
    // Three minutes of rest after a sprint.
    expect((reserve[STOPS[1][1] - 1] ?? 0) - (reserve[STOPS[1][0]] ?? 0)).toBeGreaterThan(20);

    await ride(STOPS[2][0] + 30);
    group = false;
    await ride(STOPS[2][0] + 40);
    expect((await engine.ask("how strong are the riders around me?")).quickText).toMatch(/^No other riders/);
    group = true;
    await ride(END_S);

    expect(worstM).toBeLessThan(HUD_TOLERANCE_M);
    // The climbs and the reserve, a few times an hour. At a stop, that the reserve is back, and nothing of a sleeping meter.
    expect(said.filter((a) => !/^(climb|reserve)-/.test(a.rule))).toEqual([]);
    expect(said.filter((a) => a.atStop && a.rule !== "reserve-back-60")).toEqual([]);
    expect(said.length).toBeLessThanOrEqual(8);
    const race = await live.finish();
    expect(race).toMatchObject({ mode: "ride", raceDistanceM: 0, road: { route: PLAIN_LOOP.name } });
    expect(Math.abs((race.road?.distanceM ?? 0) - live.zwift.distanceM)).toBeLessThan(HUD_TOLERANCE_M);
    // All of it, though the power is only known since the rider joined.
    expect(Math.abs((race.road?.timeS ?? 0) - END_S)).toBeLessThanOrEqual(2);
  });

  it("counts a distance typed on the way down to its end, whatever the stops and the route", async () => {
    let fromM = 0;
    const engine = await join(() => {
      fromM = live.zwift.distanceM;
      live.start(30_000, undefined, { rider: RIDER });
    });
    const toGoM = () => Math.max(0, fromM + 30_000 - live.zwift.distanceM);
    const said: { rule: string; toGoM: number }[] = [];
    let worstM = 0;
    let doneS: number | undefined;
    await live.ride(() => toGoM() === 0 && atS() > (doneS ?? Infinity) + 120, () => {
      if (inStop()) live.zwift.brake();
      if (atS() === 2640) live.zwift.chooseRoute(OTHER_WAY, live.nowMs);
      if (toGoM() === 0) doneS ??= atS();
      if (atS() % 60 === 0) worstM = Math.max(worstM, Math.abs(live.remainingM - toGoM()));
      for (const a of engine.alerts.slice(said.length)) said.push({ rule: a.rule, toGoM: toGoM() });
    }, power);
    expect(worstM).toBeLessThan(HUD_TOLERANCE_M);
    for (const km of [5, 2, 1]) expect(Math.abs((said.find((a) => a.rule === `to-go-${km}km`)?.toGoM ?? 0) - km * 1000)).toBeLessThan(HUD_TOLERANCE_M);
    expect(said.length).toBeLessThanOrEqual(10);
    const { summary, road } = await live.finish();
    expect(Math.abs((road?.distanceM ?? 0) - 30_000)).toBeLessThan(HUD_TOLERANCE_M);
    expect(Math.abs(summary.durationS - ((doneS ?? 0) - JOINED_S))).toBeLessThanOrEqual(5);
  });
});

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
