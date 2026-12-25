import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RaceEngine } from "../app/renderer/src/race/engine";
import { listRaces } from "../app/main/raceJournal";
import { RaceSession } from "../src/live/session";
import { expectFinishAtTheLine, HUD_TOLERANCE_M, LiveRace, MAX_STEP_M, MODEL, RIDER } from "./fixtures/liveRace";
import { EARLY_LOOP, PLAIN_LOOP, type SimRoute } from "./fixtures/liveZwift";

/**
 * Whole races replayed second by second against a simulated Zwift that writes its files as the game does
 * (tests/fixtures/liveZwift.ts). They follow the steps of docs/FIELD-TESTS.md, but do not replace them: the
 * simulation only knows what was observed of the game so far.
 */

vi.mock("../app/renderer/src/ble/sensors", () => import("./fixtures/sensorLinks"));

// Each test replays up to an hour of riding: a slow CI machine needs more than the default 5 s.
vi.setConfig({ testTimeout: 30_000 });

let live: LiveRace;
beforeEach(() => {
  live = new LiveRace(new Date(2026, 2, 14, 18, 0, 0).getTime());
});
afterEach(() => live.close());

const remainingM = () => live.remainingM;
const errorM = (laps?: number) => live.errorM(laps);
const ready = (route: SimRoute) => live.ready(route);
const rideOnce = (route: SimRoute) => live.rideOnce(route);
const follow = (laps?: number) => live.follow(laps);
const untilToGo = (m: number, laps?: number) => live.untilToGo(m, laps);

describe("a race followed live", () => {
  it("agrees with the game's display when Start is pressed before the ride", async () => {
    await ready(PLAIN_LOOP);
    live.start(11_000);
    await live.wait(30);
    live.zwift.startRide(live.nowMs);
    const { seen, each } = follow();
    for (const m of [5000, 2000, 1000]) {
      await live.ride(untilToGo(m), each);
      expect(errorM()).toBeLessThan(HUD_TOLERANCE_M);
    }
    await live.ride(() => live.zwift.distanceM > 11_200, each);
    expect(seen.maxStepM).toBeLessThan(MAX_STEP_M);
    expectFinishAtTheLine(seen);
    expect(live.engine?.alerts.map((a) => a.rule)).toEqual(["to-go-5km", "to-go-2km", "to-go-1km"]);
  });

  it("agrees with it when the speed follows the power and the road, then keeps the race and nothing to resume", async () => {
    live.physics = true;
    await ready(PLAIN_LOOP);
    live.start(11_000, undefined, { rider: RIDER });
    live.zwift.startRide(live.nowMs);
    const { seen, each } = follow();
    let worstM = 0;
    // From 18 km/h on the climb to 62 in the descent, with a minute of attack every five.
    await live.ride(untilToGo(0), () => {
      each();
      // The first write of the ride file comes after 40 s.
      if (Number.isFinite(remainingM())) worstM = Math.max(worstM, errorM());
    }, (t) => (t % 300 < 60 ? 330 : 235));
    await live.ride(() => live.zwift.distanceM > 11_300, each, () => 120);
    expect(worstM).toBeLessThan(HUD_TOLERANCE_M);
    expect(seen.maxStepM).toBeLessThan(MAX_STEP_M);
    expectFinishAtTheLine(seen);

    const race = await live.finish();
    expect(race).toMatchObject({ raceDistanceM: 11_000, road: { route: PLAIN_LOOP.name } });
    expect(await listRaces(live.journalDir)).toEqual([race]);
    expect(await live.saved()).toBeUndefined();
  });

  it("keeps the summit of a road never ridden before, which the game's file tells after the line", async () => {
    // 4 km at 5 %, the finish at the top, then a descent.
    const altitude = (m: number) => (m < 2000 ? 100 : m < 6000 ? 100 + 0.05 * (m - 2000) : 300 - 0.03 * (m - 6000));
    await ready({ name: "Made-up Summit", leadinM: 500, routeM: 5500, firstFinishM: 6000, checkpoints: 40, altitude });
    live.start(6000);
    live.zwift.startRide(live.nowMs);
    // The rider rolls on for a minute before ending the race.
    await live.ride(() => live.zwift.distanceM > 6600);
    const { road } = await live.finish();
    const alt = road?.altM ?? [];
    expect(alt.filter((v) => v === null)).toEqual([]);
    expect(alt.at(-1)).toBeGreaterThan(295);
    expect(road?.distanceM).toBeCloseTo(6000, -2);
  });

  it("says nothing more to a rider told to stop, until they ask again", async () => {
    await ready(PLAIN_LOOP);
    live.start(11_000);
    live.zwift.startRide(live.nowMs);
    await live.ride(untilToGo(2200));
    const engine = live.engine as RaceEngine;
    const said = engine.alerts.length;
    expect((await engine.ask("my chest hurts")).quickText).toMatch(/^Stop riding now/);
    // "2 km to go: you can hold 351 W to the line" was heard, and shown in place of "Stop riding now".
    await live.ride(untilToGo(1400));
    expect(engine.alerts.slice(said).map((a) => a.text)).toEqual([]);
    await engine.ask("how am I doing?");
    await live.ride(untilToGo(900));
    expect(engine.alerts.slice(said).map((a) => a.rule)).toEqual(["to-go-1km"]);
  });

  it("still says nothing to them once the app is reopened", async () => {
    await ready(PLAIN_LOOP);
    live.start(11_000);
    live.zwift.startRide(live.nowMs);
    await live.ride(untilToGo(2200));
    await live.engine?.ask("my chest hurts");
    await live.kill();
    await live.launch();
    await live.connectSensors();
    const engine = await live.resume();
    const said = engine.alerts.length;
    await live.ride(untilToGo(1400));
    expect(engine.alerts.slice(said).map((a) => a.text)).toEqual([]);
  });

  it("agrees with it when Start is pressed before the game has written its ride file", async () => {
    await ready(PLAIN_LOOP);
    live.zwift.startRide(live.nowMs);
    let s = 0;
    await live.ride(() => ++s === 25);
    live.start(11_000);
    await live.ride(untilToGo(5000));
    expect(errorM()).toBeLessThan(HUD_TOLERANCE_M);
  });

  it("counts the target from the press of Start in a ride already well under way", async () => {
    await ready(PLAIN_LOOP);
    live.zwift.startRide(live.nowMs);
    await live.ride(() => live.zwift.distanceM > 3000);
    const fromM = live.zwift.distanceM;
    live.start(5000);
    await live.ride(() => live.zwift.distanceM > fromM + 2000);
    expect(Math.abs(remainingM() - 3000)).toBeLessThan(HUD_TOLERANCE_M);
  });

  it("ends a race of three laps at the third one", async () => {
    await ready(PLAIN_LOOP);
    live.start(31_000);
    live.zwift.startRide(live.nowMs);
    const { seen, each } = follow(3);
    await live.ride(() => live.zwift.distanceM > 11_100, each);
    expect(seen.finishedMs).toBeUndefined();
    expect(errorM(3)).toBeLessThan(HUD_TOLERANCE_M);
    await live.ride(() => live.zwift.distanceM > 31_100, each);
    expect(seen.maxStepM).toBeLessThan(MAX_STEP_M);
    expectFinishAtTheLine(seen);
  }, 30_000);

  it("keeps the finish line crossed once the ride is saved in the game", async () => {
    await ready(EARLY_LOOP);
    live.start(11_000);
    await rideOnce(EARLY_LOOP);
    expect(live.engine?.progress()).toMatchObject({ finished: true, remainingM: 0 });
    // Back in the menus, another route is set.
    await live.wait(120);
    live.zwift.chooseRoute(PLAIN_LOOP, live.nowMs);
    await live.wait(5);
    expect(live.engine?.progress()).toMatchObject({ finished: true, remainingM: 0 });
  });
});

describe("a route ridden twice", () => {
  /** The first ride teaches the finish (520 m early) and the road; the same route is chosen again. */
  async function second(pauseS = 300): Promise<void> {
    await ready(EARLY_LOOP);
    await rideOnce(EARLY_LOOP);
    await live.wait(pauseS);
    live.zwift.chooseRoute(EARLY_LOOP, live.nowMs);
    await live.wait(10);
  }

  it("places the finish where the game ended the first ride, without restarting the app", async () => {
    await second();
    // What the start screen reads.
    expect(live.course?.rideStartMs).toBeUndefined();
    expect(live.course?.finish?.basis).toBe("learned");
    expect(Math.abs((live.course?.finish?.finishM ?? 0) - EARLY_LOOP.firstFinishM)).toBeLessThan(HUD_TOLERANCE_M);
    expect(live.course?.profile?.rides).toBe(1);

    live.start(10_500); // 10.5 km, as the start screen rounds it.
    live.zwift.startRide(live.nowMs);
    const { seen, each } = follow();
    for (const m of [5000, 2000, 1000]) {
      await live.ride(untilToGo(m), each);
      expect(errorM()).toBeLessThan(HUD_TOLERANCE_M);
    }
    await live.ride(() => live.zwift.distanceM > 10_700, each);
    expect(seen.maxStepM).toBeLessThan(MAX_STEP_M);
    expectFinishAtTheLine(seen);
  }, 30_000);

  it("moves a finish typed as lead-in + length to the game's, a little at a time, right after another ride", async () => {
    await second(5);
    live.start(11_000);
    live.zwift.startRide(live.nowMs);
    const { seen, each } = follow();
    await live.ride(untilToGo(5000), each);
    expect(errorM()).toBeLessThan(HUD_TOLERANCE_M);
    expect(seen.maxStepM).toBeLessThan(MAX_STEP_M);
  }, 30_000);

  it("keeps the road of the race in its journal, without the cool-down", async () => {
    await second();
    live.start(10_500);
    live.zwift.startRide(live.nowMs);
    await live.ride(() => live.zwift.distanceM > EARLY_LOOP.firstFinishM);
    await live.ride(() => live.zwift.distanceM > EARLY_LOOP.firstFinishM + 800);
    // The ride is saved in the game and another route is chosen: the road stays that of the race.
    live.zwift.saveRide(live.nowMs);
    await live.wait(10);
    live.zwift.chooseRoute(PLAIN_LOOP, live.nowMs);
    await live.wait(5);
    const engine = live.engine as RaceEngine;
    engine.stop();
    const { road } = engine.journal();
    expect(road?.route).toBe(EARLY_LOOP.name);
    expect(Math.abs((road?.distanceM ?? 0) - EARLY_LOOP.firstFinishM)).toBeLessThan(HUD_TOLERANCE_M);
    const alt = (road?.altM ?? []).filter((v) => v !== null);
    // 1.5 km at 5 %.
    expect(Math.max(...alt) - Math.min(...alt)).toBeGreaterThan(65);
  }, 30_000);

  it("leaves blank the road ridden before the game started another ride", async () => {
    await second();
    live.start(10_500);
    live.zwift.startRide(live.nowMs);
    await live.ride(() => live.zwift.distanceM > 3000);
    // The game crashed: the rider comes back in a ride that counts from zero, with 7.5 km to go.
    live.zwift.startRide(live.nowMs);
    await live.ride(() => live.zwift.distanceM > 7600);
    const engine = live.engine as RaceEngine;
    engine.stop();
    const { road } = engine.journal();
    expect(Math.abs((road?.distanceM ?? 0) - 10_500)).toBeLessThan(2 * HUD_TOLERANCE_M);
    const known = (road?.altM ?? []).map((v) => v !== null);
    expect(known.indexOf(true) / known.length).toBeCloseTo(3000 / 10_500, 1);
    expect(known.slice(known.indexOf(true)).every(Boolean)).toBe(true);
  }, 30_000);

  it("announces the climb ahead", async () => {
    await second();
    live.start(10_500);
    live.zwift.startRide(live.nowMs);
    await live.ride(() => live.zwift.distanceM > 2500);
    const course = (live.engine as RaceEngine).courseContext();
    expect(course?.profile.confidence).not.toBe("low");
    expect(Math.abs((course?.positionM ?? 0) - live.zwift.distanceM)).toBeLessThan(HUD_TOLERANCE_M);
    // The climb starts at 4 km: 1.5 km at 5 %.
    const answer = await (live.engine as RaceEngine).ask("what's ahead?");
    expect(answer.quickText).toMatch(/^Climb in 1\.[3-5] km: 1\.[4-6] km at (4\.\d|5)%/);
    // The coach says it by itself 800 m before the foot, once.
    await live.ride(() => live.zwift.distanceM > 4500);
    const climbs = (live.engine as RaceEngine).alerts.filter((x) => x.rule === "climb-ahead");
    expect(climbs.map((x) => x.text)).toEqual([expect.stringMatching(/^Climb in [78]\d0 m: 1\.[4-6] km at (4\.\d|5)%\. You can hold \d+ W to the top\.$/)]);
  }, 30_000);

  it("says nothing of a road never ridden", async () => {
    await ready(PLAIN_LOOP);
    live.start(11_000);
    live.zwift.startRide(live.nowMs);
    await live.ride(() => live.zwift.distanceM > 500);
    const answer = await (live.engine as RaceEngine).ask("what's ahead?");
    expect(answer.quickText).toMatch(/unknown/i);
  });
});

describe("a ride left in the game without being saved", () => {
  /** The road is known from an earlier ride; then a warm-up on it, left for the menu, and the ride of the race. */
  async function warmedUp(): Promise<void> {
    await ready(EARLY_LOOP);
    await rideOnce(EARLY_LOOP);
    await live.wait(300);
    live.zwift.chooseRoute(EARLY_LOOP, live.nowMs);
    live.zwift.openRide(live.nowMs);
    live.zwift.startRide(live.nowMs);
    await live.ride(() => live.zwift.distanceM > 3000);
    live.zwift.leaveRide(live.nowMs);
    await live.wait(30);
  }

  async function raceToTheFinish(): Promise<void> {
    const { seen, each } = follow();
    await live.ride(untilToGo(5000), each);
    expect(errorM()).toBeLessThan(HUD_TOLERANCE_M);
    await live.ride(() => live.zwift.distanceM > 10_700, each);
    expectFinishAtTheLine(seen);
  }

  it("says nothing of the race started in the next one", async () => {
    await warmedUp();
    live.zwift.openRide(live.nowMs);
    live.zwift.startRide(live.nowMs);
    let s = 0;
    await live.ride(() => ++s === 10);
    live.start(10_500);
    await raceToTheFinish();
  }, 30_000);

  it("says nothing of the race either when Start is pressed in the menu", async () => {
    await warmedUp();
    live.start(10_500);
    await live.wait(20);
    live.zwift.openRide(live.nowMs);
    live.zwift.startRide(live.nowMs);
    await raceToTheFinish();
  }, 30_000);
});

describe("Zwift closed during a race, or crashed", () => {
  /** It logs a position every 8 s: nothing tells what was ridden after the last one. */
  const LAST_KNOWN_M = HUD_TOLERANCE_M + 8 * 11;

  beforeEach(async () => {
    live.zwiftRuns = true;
    await ready(PLAIN_LOOP);
    live.start(11_000);
    live.zwift.startRide(live.nowMs);
    await live.ride(untilToGo(5000));
    live.zwiftRuns = false;
  });

  it("leaves the distance where the ride stopped", async () => {
    await live.wait(25);
    // 0 km to go after 8 minutes otherwise: the distance went on by itself for a quarter of an hour.
    for (let i = 0; i < 20; i++) {
      await live.wait(30);
      expect(errorM()).toBeLessThan(LAST_KNOWN_M);
    }
    expect(live.engine?.liveSpeedKmh()).toBeUndefined();
  });

  it("leaves it there once Borduro is opened again", async () => {
    await live.kill();
    await live.wait(200);
    await live.launch();
    await live.resume();
    for (const seconds of [5, 300]) {
      await live.wait(seconds);
      expect(errorM()).toBeLessThan(LAST_KNOWN_M);
    }
  });

  it("follows a Zwift that the list of programs does not name", async () => {
    await live.ride(untilToGo(1000), () => expect(errorM()).toBeLessThan(HUD_TOLERANCE_M));
  });
});

describe("the computer asleep during a race", () => {
  it("counts the sleep as a gap, never as riding", async () => {
    await ready(PLAIN_LOOP);
    const engine = live.start(11_000);
    live.zwift.startRide(live.nowMs);
    let t = 0;
    await live.ride(() => t === 120, () => t++);
    const before = engine.session.summary();
    expect(before.gapS).toBeLessThan(5);
    expect(engine.session.average(30)).toBeGreaterThan(0);

    // Lid closed for an hour: the wall clock moves on, performance.now() does not.
    vi.setSystemTime(Date.now() + 3600_000);
    await live.ride(() => t === 125, () => t++);
    expect(engine.session.summary().gapS - before.gapS).toBeGreaterThan(3590);
    // Five seconds of riding do not make a 30-second average, and the ones before the sleep are an hour old.
    expect(engine.session.average(30)).toBeUndefined();
    expect(engine.inProgress().resume.balanceAtMs).toBeGreaterThan(Date.now() - 3000);

    // The curves stay on the clock of the advice: the last reading is now, with a hole for the hour asleep.
    const trace = engine.journal().trace;
    if (!trace) throw new Error("no curves");
    const endS = trace.startS + trace.power.length * trace.stepS;
    expect(Math.abs(endS - engine.elapsedS())).toBeLessThanOrEqual(2 * trace.stepS);
    const asleep = trace.power.slice(Math.ceil(130 / trace.stepS), -2);
    expect(asleep.length).toBeGreaterThan(300);
    expect(asleep.every((w) => w === null)).toBe(true);
  }, 30_000);
});

describe("Borduro killed during a race", () => {
  const power = (t: number) => (t % 120 < 40 ? 330 : 215);

  it("comes back with the game's distance, the reserve ridden meanwhile and the earlier question", async () => {
    await ready(PLAIN_LOOP);
    live.start(11_000);
    live.zwift.startRide(live.nowMs);
    const reference = new RaceSession(MODEL);
    let t = 0;
    const ride = (until: () => boolean, each?: () => void) =>
      live.ride(until, () => {
        reference.addPower(live.zwift.lastSample?.power ?? 0, t++);
        each?.();
      }, () => power(t));

    await ride(() => t === 400);
    await live.engine?.ask("how am I doing?");
    await ride(() => t === 405);
    await live.kill();
    await ride(() => t === 565);

    await live.launch();
    await live.connectSensors();
    const pending = await live.pending();
    expect(pending).toMatchObject({ kind: "resumable", mode: "race" });
    // The offer reads the game's last write: up to 40 s of riding behind.
    const offeredM = pending?.kind === "resumable" ? (pending.remainingM ?? 0) : 0;
    expect(offeredM - live.zwift.toGoM()).toBeGreaterThanOrEqual(0);
    expect(offeredM - live.zwift.toGoM()).toBeLessThan(450);

    await ride(() => t === 570);
    const engine = await live.resume();
    expect(engine.resumed?.missingS).toBeLessThanOrEqual(45);
    expect((engine.resumed?.filledS ?? 0) + (engine.resumed?.missingS ?? 0)).toBeGreaterThan(160);
    expect(engine.exchanges.map((e) => e.question)).toEqual(["how am I doing?"]);
    expect(errorM()).toBeLessThan(HUD_TOLERANCE_M);
    // Only the seconds the game had not written yet are missing from the reserve.
    expect(Math.abs(engine.session.balanceJ - reference.balanceJ) / MODEL.wPrime).toBeLessThan(0.17);

    // The curves go on where they were, on the race clock, with a hole only where nothing was recorded.
    const trace = engine.journal().trace;
    if (!trace) throw new Error("No curves");
    expect(Math.abs(trace.startS + trace.power.length * trace.stepS - engine.elapsedS())).toBeLessThanOrEqual(2 * trace.stepS);
    expect(trace.power.filter((w) => w === null).length * trace.stepS).toBeLessThanOrEqual(60);
    const surge = Math.round((330 - trace.startS) / trace.stepS);
    expect([330, 215]).toContain(trace.power[surge]);

    const { seen, each } = follow();
    await ride(() => live.zwift.distanceM > 11_200, each);
    expect(seen.maxStepM).toBeLessThan(MAX_STEP_M);
    expectFinishAtTheLine(seen);

    // Frozen at the finish: the review reads the same curves however long it stays open.
    engine.stop();
    const final = engine.journal().trace;
    await live.wait(30);
    expect(engine.journal().trace).toEqual(final);
  }, 30_000);

  it("keeps the learned finish and the distance to go steady across the restart", async () => {
    await ready(EARLY_LOOP);
    await rideOnce(EARLY_LOOP);
    await live.wait(300);
    live.zwift.chooseRoute(EARLY_LOOP, live.nowMs);
    await live.wait(10);
    live.start(11_000);
    live.zwift.startRide(live.nowMs);
    await live.ride(untilToGo(6000));
    expect(errorM()).toBeLessThan(HUD_TOLERANCE_M);
    await live.kill();
    await live.ride(untilToGo(5000));
    await live.launch();
    // Resumed at once, before the log and the ride file are read again.
    await live.resume();
    const { seen, each } = follow();
    let worstM = 0;
    await live.ride(untilToGo(3000), () => {
      each();
      worstM = Math.max(worstM, errorM());
    });
    expect(worstM).toBeLessThan(HUD_TOLERANCE_M);
    expect(seen.maxStepM).toBeLessThan(MAX_STEP_M);
    await live.ride(() => live.zwift.distanceM > 10_700, each);
    expectFinishAtTheLine(seen);
  }, 30_000);

  it("keeps the distance corrected by hand, and never ends that race by itself", async () => {
    await ready(EARLY_LOOP);
    await rideOnce(EARLY_LOOP);
    await live.wait(300);
    live.zwift.chooseRoute(EARLY_LOOP, live.nowMs);
    await live.wait(10);
    live.start(11_000);
    live.zwift.startRide(live.nowMs);
    await live.ride(untilToGo(6000));
    live.engine?.calibrateRemainingKm(7);
    const lineM = live.zwift.distanceM + 7000;
    const offM = () => Math.abs(remainingM() - (lineM - live.zwift.distanceM));
    let worstM = 0;
    const each = () => (worstM = Math.max(worstM, offM()));
    await live.ride(untilToGo(5000), each);
    await live.kill();
    await live.ride(untilToGo(4000));
    await live.launch();
    await live.resume();
    await live.ride(() => live.zwift.distanceM > 10_700, each);
    expect(worstM).toBeLessThan(HUD_TOLERANCE_M);
    expect(live.engine?.progress()?.finished).toBeUndefined();
  }, 30_000);

  it("leaves the cool-down out of the race when it comes back past the finish", async () => {
    await ready(PLAIN_LOOP);
    live.start(2000);
    live.zwift.startRide(live.nowMs);
    await live.ride(() => live.zwift.distanceM > 2300);
    await live.kill();
    await live.ride(() => live.zwift.distanceM > 2600);
    await live.launch();
    const engine = await live.resume();
    await live.ride(() => live.zwift.distanceM > 3000);
    engine.stop();
    expect(Math.abs((engine.journal().road?.distanceM ?? 0) - 2000)).toBeLessThan(HUD_TOLERANCE_M);
  });

  it("puts the earlier advice back at its time in a ride joined under way", async () => {
    await ready(PLAIN_LOOP);
    live.zwift.startRide(live.nowMs);
    await live.ride(() => live.zwift.distanceM > 3000);
    live.start(11_000, { kind: "sensors", fromRideStart: true });
    // Hard enough for the coach to speak first.
    await live.ride(() => (live.engine?.alerts.length ?? 0) > 0, undefined, () => 330);
    await live.engine?.ask("how am I doing?");
    const said = [live.engine?.alerts[0]?.atMs, live.engine?.exchanges[0]?.atMs];
    await live.kill();
    await live.launch();
    const engine = await live.resume();
    const back = [engine.alerts[0]?.atMs, engine.exchanges[0]?.atMs];
    back.forEach((atMs, i) => expect(Math.abs((atMs ?? 0) - (said[i] ?? 0))).toBeLessThanOrEqual(1000));
  });

  it("saves the race as interrupted when the game's ride ended long ago", async () => {
    await ready(PLAIN_LOOP);
    live.start(11_000);
    live.zwift.startRide(live.nowMs);
    await live.ride(() => live.zwift.distanceM > 4000);
    await live.engine?.ask("how am I doing?");
    await live.kill();
    await live.ride(() => live.zwift.distanceM > 5000);
    live.zwift.saveRide(live.nowMs);
    vi.setSystemTime(live.nowMs + 3_600_000);
    await live.launch();
    expect(await live.pending()).toMatchObject({ kind: "interrupted" });
    const [race] = await listRaces(live.journalDir);
    expect(race).toMatchObject({ interrupted: true, exchanges: [{ question: "how am I doing?" }] });
    expect(await live.saved()).toBeUndefined();
  });
});
