import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RaceEngine } from "../app/renderer/src/race/engine";
import { listRaces, raceRecords } from "../app/main/raceJournal";
import { expectFinishAtTheLine, HUD_TOLERANCE_M, LiveRace, RIDER } from "./fixtures/liveRace";
import { PLAIN_LOOP } from "./fixtures/liveZwift";
import { sensorLinks } from "./fixtures/sensorLinks";

/**
 * A race the rider gives up on the way, or ends without a word to Borduro (see liveRace.test.ts for the simulation).
 * What the game does with the file of a ride left unsaved, and when it is seen to be closed, is only partly known.
 */

vi.mock("../app/renderer/src/ble/sensors", () => import("./fixtures/sensorLinks"));
vi.setConfig({ testTimeout: 30_000 });

const RACE_M = 11_000;
/** Where the rider gives up, on the climb: 5.5 km to go, and the kilometres announced are all still ahead. */
const GIVEN_UP_M = 5500;
/** The game first writes its ride file after 40 s. */
const FIRST_WRITE_S = 45;

let live: LiveRace;
beforeEach(() => {
  // Up to an hour is simulated here, second by second: on the real disk, its flushes alone could outlast the time limit.
  live = new LiveRace(new Date(2026, 2, 14, 18, 0, 0).getTime(), { disk: "memory" });
});
afterEach(() => live.close());

/** A race ridden to `m` metres, the last 1.5 km hard. */
async function raceTo(m: number, hardW = 340): Promise<RaceEngine> {
  live.physics = true;
  live.heart = (power) => 100 + power / 4;
  live.running("zwift");
  await live.ready(PLAIN_LOOP);
  live.zwift.openRide(live.nowMs);
  live.zwift.startRide(live.nowMs);
  const race = live.start(RACE_M, { kind: "sensors", fromRideStart: true }, { rider: RIDER });
  await live.ride(() => live.zwift.distanceM > m - 1500);
  await live.ride(() => live.zwift.distanceM > m, undefined, () => hardW);
  return race;
}

/** The rider gives up there, the reserve low. */
async function raceGivenUp(): Promise<RaceEngine> {
  const race = await raceTo(GIVEN_UP_M);
  expect(race.session.balancePercent).toBeLessThan(40);
  return race;
}

/** Rides without a sensor: the trainer sleeps, only the game still writes. */
async function rideAsleep(seconds: number, each: () => void): Promise<void> {
  const { power, hr } = sensorLinks;
  delete sensorLinks.power;
  delete sensorLinks.hr;
  let s = 0;
  await live.ride(() => ++s >= seconds, each, () => 0);
  Object.assign(sensorLinks, { power, hr });
}

const rules = (race: RaceEngine, from = 0) => race.alerts.slice(from).map((a) => a.rule);
const milestones = (race: RaceEngine) => rules(race).filter((rule) => rule.startsWith("to-go"));
const history = async () => raceRecords(await listRaces(live.journalDir));

describe("a race given up", () => {
  it.each<[string, number, () => Promise<void>]>([
    ["presses Finish at once", HUD_TOLERANCE_M, async () => undefined],
    ["goes back to the menu without saving, soft-pedals, then gets off", HUD_TOLERANCE_M, async () => {
      live.zwift.leaveRide(live.nowMs);
      await live.pedal(180, 100);
      await live.pedal(60, 0);
      await live.wait(600);
    }],
    // Shown as an estimate: the distance goes on for a few seconds before it is held.
    ["closes Zwift and gets off", 250, async () => {
      live.running(undefined);
      await live.pedal(60, 0);
      await live.wait(900);
    }],
  ])("leaves alone a rider who %s, and is saved as it was ridden", async (_how, shownWithinM, giveUp) => {
    const race = await raceGivenUp();
    const said = race.alerts.length;
    const ridden = race.session.summary();
    await giveUp();
    expect(race.alerts.slice(said).map((a) => a.text)).toEqual([]);
    expect(Math.abs(live.remainingM - (RACE_M - GIVEN_UP_M))).toBeLessThan(shownWithinM);

    const journal = await live.finish();
    expect(Math.abs(journal.summary.durationS - ridden.durationS)).toBeLessThanOrEqual(5);
    expect(journal.summary.avgPower).toBeCloseTo(ridden.avgPower as number, -1);
    expect(Math.abs((journal.road?.distanceM ?? 0) - GIVEN_UP_M)).toBeLessThan(HUD_TOLERANCE_M);
    // Kept in the journal, but not one of the races of 11 km the coach compares with.
    expect(await listRaces(live.journalDir)).toEqual([journal]);
    expect(await history()).toEqual([]);
    expect(await live.pending()).toBeUndefined();
  });

  it("is not ridden to the finish for a rider who stopped when the game crashed", async () => {
    const race = await raceGivenUp();
    const said = race.alerts.length;
    let nearestM = Infinity;
    // Nothing tells that the game is gone: only the trainer says that nobody pedals.
    await live.pedal(16 * 60, 0, () => (nearestM = Math.min(nearestM, live.remainingM)));
    expect(rules(race, said)).toEqual([]);
    expect(RACE_M - GIVEN_UP_M - nearestM).toBeLessThan(400);
    expect((await live.finish()).road?.distanceM).toBeLessThan(GIVEN_UP_M + 400);
  });

  it("goes on in the ride that follows a crash of the game", async () => {
    const race = await raceGivenUp();
    await live.pedal(120, 100);
    live.zwift.reopen(live.nowMs);
    await live.pedal(60, 100);
    live.zwift.openRide(live.nowMs);
    live.zwift.chooseRoute(PLAIN_LOOP, live.nowMs);
    live.zwift.startRide(live.nowMs);
    let s = 0;
    let worstM = 0;
    // The race has 5.5 km left, wherever the new ride takes place.
    const toGoM = () => RACE_M - GIVEN_UP_M - live.zwift.distanceM;
    await live.ride(() => toGoM() <= 0, () => {
      if (++s > FIRST_WRITE_S) worstM = Math.max(worstM, Math.abs(live.remainingM - Math.max(0, toGoM())));
    });
    expect(worstM).toBeLessThan(HUD_TOLERANCE_M);
    expect(milestones(race)).toEqual(["to-go-5km", "to-go-2km", "to-go-1km"]);
    const journal = await live.finish();
    expect(Math.abs((journal.road?.distanceM ?? 0) - RACE_M)).toBeLessThan(HUD_TOLERANCE_M);
    expect(await history()).toHaveLength(1);
  });

  it("starts over with a rider who goes again at once", async () => {
    const race = await raceGivenUp();
    live.zwift.leaveRide(live.nowMs);
    await live.pedal(60, 100);
    live.zwift.openRide(live.nowMs);
    live.zwift.startRide(live.nowMs);
    const { seen, each } = live.follow();
    let s = 0;
    let worstM = 0;
    await live.ride(live.untilToGo(0), () => {
      each();
      if (++s > FIRST_WRITE_S) worstM = Math.max(worstM, live.errorM());
    });
    await live.ride(() => live.zwift.distanceM > RACE_M + 50, each);
    expect(worstM).toBeLessThan(HUD_TOLERANCE_M);
    expectFinishAtTheLine(seen);
    expect(milestones(race)).toEqual(["to-go-5km", "to-go-2km", "to-go-1km"]);
    expect(Math.abs(((await live.finish()).road?.distanceM ?? 0) - RACE_M)).toBeLessThan(HUD_TOLERANCE_M);
  });
});

describe("a rider who gets off with everything running", () => {
  it.each([5, 20])("is left alone for %i minutes, then finds the race where they left it", async (minutes) => {
    const race = await raceGivenUp();
    let said = race.alerts.length;
    const { seen, each } = live.follow();
    let worstM = 0;
    const watch = () => {
      each();
      worstM = Math.max(worstM, live.errorM());
    };
    let s = 0;
    await live.ride(() => ++s >= 30, watch, () => 0);
    await rideAsleep(minutes * 60, watch);
    // Nothing of the trainer that fell asleep; at most that the strap went out of reach, and came back.
    expect([[], ["hr-lost", "hr-back"]]).toContainEqual(rules(race, said));

    said = race.alerts.length;
    await live.ride(live.untilToGo(0), watch, () => 200);
    await live.ride(() => live.zwift.distanceM > RACE_M + 50, watch, () => 100);
    expect(worstM).toBeLessThan(HUD_TOLERANCE_M);
    expectFinishAtTheLine(seen);
    expect(rules(race, said)).toEqual(["reserve-back-60", "to-go-5km", "to-go-2km", "to-go-1km"]);
  });
});

describe("after the finish", () => {
  it.each([
    ["sprinted", 10_500, 400],
    ["soft-pedalled", 8000, 100],
  ])("says nothing to a rider who %s to the line until they press Finish, and leaves the cool-down out", async (_how, m, lastW) => {
    const race = await raceTo(m, 400);
    await live.ride(live.untilToGo(0), undefined, () => lastW);
    // They ride on for 3 minutes, stop, and the sensors fall asleep.
    const said = race.alerts.length;
    const ridden = race.session.summary();
    let s = 0;
    await live.ride(() => ++s >= 240, undefined, (t) => (t < 180 ? 100 : 0));
    await live.wait(180);
    expect(race.alerts.slice(said).map((a) => a.text)).toEqual([]);

    const journal = await live.finish();
    expect(Math.abs(journal.summary.durationS - ridden.durationS)).toBeLessThanOrEqual(5);
    expect(journal.summary.avgPower).toBeCloseTo(ridden.avgPower as number, 0);
    const { startS, stepS, power } = journal.trace as NonNullable<typeof journal.trace>;
    expect(startS + power.length * stepS - ridden.durationS).toBeLessThanOrEqual(10);
    expect(Math.abs((journal.road?.distanceM ?? 0) - RACE_M)).toBeLessThan(HUD_TOLERANCE_M);
    expect(await history()).toHaveLength(1);
  });
});

describe("Borduro closed before the press on Finish", () => {
  /** Opened again: at once the race can be resumed, a quarter of an hour later it is saved. */
  async function reopened() {
    await live.kill();
    await live.wait(120);
    await live.launch();
    const soon = await live.pending();
    await live.kill();
    await live.wait(900);
    await live.launch();
    return { soon, later: await live.pending() };
  }

  it("keeps a race given up out of the race history", async () => {
    await raceGivenUp();
    live.zwift.leaveRide(live.nowMs);
    await live.pedal(60, 0);
    const { soon, later } = await reopened();
    expect(soon).toMatchObject({ kind: "resumable", mode: "race" });
    expect(later).toMatchObject({ kind: "interrupted", journal: { interrupted: true, raceDistanceM: RACE_M } });
    expect(await history()).toEqual([]);
  });

  it("saves a race whose line was crossed as any other", async () => {
    const race = await raceTo(8000);
    await live.ride(() => live.zwift.distanceM > RACE_M + 100);
    const said = rules(race);
    const { soon, later } = await reopened();
    expect(soon).toMatchObject({ kind: "resumable", remainingM: 0 });
    expect(later?.journal.interrupted).toBeUndefined();
    expect(later?.journal.alerts?.map((a) => a.rule)).toEqual(said);
    expect(await history()).toHaveLength(1);
  });
});
