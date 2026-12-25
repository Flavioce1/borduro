import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listRaces } from "../app/main/raceJournal";
import type { RaceJournal } from "../app/shared/api";
import { expectFinishAtTheLine, HUD_TOLERANCE_M, LiveRace } from "./fixtures/liveRace";
import type { SimRoute } from "./fixtures/liveZwift";

/**
 * Two races the same evening, a few minutes apart (see liveRace.test.ts for the simulation). What the game writes
 * between two rides is only partly known: whether it sets the route again when the rider does not choose it, and
 * whether the file of a ride left unsaved stays on disk. Each race must hold in every case.
 */

vi.mock("../app/renderer/src/ble/sensors", () => import("./fixtures/sensorLinks"));
vi.setConfig({ testTimeout: 30_000 });

/** A flat loop the game ends 300 m before the length its log gives. */
const LOOP: SimRoute = { name: "Short Loop", leadinM: 500, routeM: 6000, firstFinishM: 6200, checkpoints: 40, altitude: () => 20 };
const OTHER: SimRoute = { ...LOOP, name: "Other Way", leadinM: 200, routeM: 7000, firstFinishM: 7200 };
const nominalM = (route: SimRoute) => route.leadinM + route.routeM;
/** The ride file is first read after 40 s; a finish learned on the first race is then reached at 25 m/s at most. */
const SETTLED_S = 60;

let live: LiveRace;
beforeEach(() => {
  live = new LiveRace(new Date(2026, 2, 14, 18, 0, 0).getTime());
});
afterEach(() => live.close());

const join = (route: SimRoute) => live.start(nominalM(route), { kind: "sensors", fromRideStart: true });

/** The first race, ridden to its finish and saved in Borduro. */
async function firstRace(): Promise<RaceJournal> {
  await live.ready(LOOP);
  live.zwift.openRide(live.nowMs);
  live.zwift.startRide(live.nowMs);
  join(LOOP);
  await live.ride(live.untilToGo(0));
  await live.ride(() => live.zwift.distanceM > LOOP.firstFinishM + 30);
  return live.finish();
}

/** The game still records the first ride. */
const coolDown = (toM = LOOP.firstFinishM + 800) => live.ride(() => live.zwift.distanceM > toM, undefined, () => 110);

function leave(saved: boolean): void {
  if (saved) live.zwift.saveRide(live.nowMs);
  live.zwift.leaveRide(live.nowMs);
}

async function restartBorduro(): Promise<void> {
  await live.kill();
  await live.launch();
  await live.connectSensors();
}

/** The second ride begins; the route is only set again when the rider chooses one. */
function open(chosen?: SimRoute): void {
  live.zwift.openRide(live.nowMs);
  if (chosen) live.zwift.chooseRoute(chosen, live.nowMs);
  live.zwift.startRide(live.nowMs);
}

/** The second race, watched to its end: what the rider reads and hears must be that of this race alone. */
async function secondRace(route: SimRoute, first: RaceJournal, knownAfterS = SETTLED_S): Promise<RaceJournal> {
  const { seen, each } = live.follow();
  const said: [rule: string, toGoM: number][] = [];
  let heard = 0;
  let s = 0;
  let worstM = 0;
  const watch = () => {
    each();
    for (const alert of live.engine?.alerts.slice(heard) ?? []) said.push([alert.rule, live.zwift.toGoM()]);
    heard = live.engine?.alerts.length ?? 0;
    if (++s > knownAfterS) worstM = Math.max(worstM, live.errorM());
  };
  await live.ride(live.untilToGo(0), watch);
  await live.ride(() => live.zwift.distanceM > route.firstFinishM + 100, watch, () => 110);
  expect(worstM).toBeLessThan(HUD_TOLERANCE_M);
  expectFinishAtTheLine(seen);
  expect(said.map(([rule]) => rule)).toEqual(["to-go-5km", "to-go-2km", "to-go-1km"]);
  said.forEach(([rule, toGoM]) => expect(Math.abs(toGoM - Number(rule.match(/\d/)?.[0]) * 1000)).toBeLessThan(HUD_TOLERANCE_M));

  // Two races in the history, each with its own road, and nothing left to resume.
  const second = await live.finish();
  expect(await listRaces(live.journalDir)).toEqual([second, first]);
  expect(second.road?.route).toBe(route.name);
  expect(Math.abs((second.road?.distanceM ?? 0) - route.firstFinishM)).toBeLessThan(HUD_TOLERANCE_M);
  expect(Date.parse(second.date)).toBeGreaterThanOrEqual(Date.parse(first.date) + first.summary.durationS * 1000);
  expect(await live.pending()).toBeUndefined();
  return second;
}

describe("a second race a few minutes after the first", () => {
  it.each<[string, SimRoute, () => Promise<void>]>([
    ["on the same route, not chosen again, the first ride saved", LOOP, async () => {
      leave(true);
      await live.wait(120);
      open();
    }],
    ["on the same route, chosen again", LOOP, async () => {
      leave(true);
      await live.wait(120);
      open(LOOP);
    }],
    ["on the same route, the first ride left without saving", LOOP, async () => {
      leave(false);
      await live.wait(120);
      open();
    }],
    ["on another route", OTHER, async () => {
      leave(true);
      await live.wait(120);
      open(OTHER);
    }],
    ["in a game closed and opened again", LOOP, async () => {
      leave(true);
      await live.wait(120);
      live.zwift.reopen(live.nowMs);
      await live.wait(60);
      open(LOOP);
    }],
    ["in a game that crashed during the cool-down", LOOP, async () => {
      await live.wait(60);
      live.zwift.reopen(live.nowMs);
      await live.wait(60);
      open(LOOP);
    }],
    ["with Borduro restarted between the two", LOOP, async () => {
      leave(true);
      await live.wait(60);
      await restartBorduro();
      await live.wait(60);
      open();
    }],
  ])("%s", async (_how, route, between) => {
    const first = await firstRace();
    await coolDown();
    await between();
    const startMs = live.nowMs;
    join(route);
    const second = await secondRace(route, first);
    // Its own time and power, without the cool-down of either race: 230 W all the way, at about 36 km/h.
    expect(Date.parse(second.date)).toBe(startMs);
    expect(Math.abs(second.summary.durationS - route.firstFinishM / 10)).toBeLessThan(20);
    expect(second.summary.avgPower).toBeCloseTo(230, 0);
    expect(second.trace?.power.slice(0, -1).every((p) => p === null || Math.round(p) === 230)).toBe(true);
  });

  it("started in Borduro while the game still records the first ride", async () => {
    const first = await firstRace();
    await coolDown(LOOP.firstFinishM + 400);
    live.start(nominalM(LOOP));
    await coolDown();
    leave(true);
    await live.wait(120);
    open();
    await secondRace(LOOP, first);
  });

  it("joined after its first two minutes", async () => {
    const first = await firstRace();
    await coolDown();
    leave(true);
    await live.wait(120);
    open();
    await live.ride(() => live.zwift.distanceM > 1000);
    join(LOOP);
    // The game's file is already there: only the learned finish has to be reached.
    await secondRace(LOOP, first, 20);
  });

  it("carried on after Borduro was closed on the way", async () => {
    const first = await firstRace();
    await coolDown();
    leave(true);
    await live.wait(120);
    open();
    join(LOOP);
    await live.ride(() => live.zwift.distanceM > 1000);
    await restartBorduro();
    expect(await live.pending()).toMatchObject({ kind: "resumable", mode: "race" });
    await live.resume();
    await secondRace(LOOP, first, 20);
  });
});
