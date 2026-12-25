import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RaceEngine } from "../app/renderer/src/race/engine";
import { NOTHING_PERSONAL, raceImage } from "../app/renderer/src/share/raceImage";
import { expectFinishAtTheLine, HUD_TOLERANCE_M, LiveRace, MAX_STEP_M, RIDER } from "./fixtures/liveRace";
import type { SimRoute } from "./fixtures/liveZwift";
import { sensorLinks } from "./fixtures/sensorLinks";

/** Races decided in a sprint, replayed second by second against a simulated Zwift (see liveRace.test.ts). */

vi.mock("../app/renderer/src/ble/sensors", () => import("./fixtures/sensorLinks"));
vi.setConfig({ testTimeout: 30_000 });

let live: LiveRace;
beforeEach(() => {
  live = new LiveRace(new Date(2026, 2, 14, 18, 0, 0).getTime());
});
afterEach(() => live.close());

const flat = (finishM: number): SimRoute => ({ name: "Flat Sprint", leadinM: 500, routeM: finishM - 500, firstFinishM: finishM, checkpoints: 60, altitude: () => 10 });

/** What the coach said by itself, how far the rider was from the line, and how long before crossing it. */
interface Heard {
  rule: string;
  text: string;
  toGoM: number;
  beforeS: number;
}

describe("a race of 22 km decided in a sprint", () => {
  interface Plan {
    /** Power in the group, until the pace rises. */
    group?: (t: number) => number;
    sprintFromM: number;
    /** Power `s` seconds into the sprint. */
    sprint: (s: number) => number;
    /** What is left in the legs once the reserve is empty. */
    blownW?: number;
    /** Called each second, with the seconds since the line (0 before it). */
    each?: (afterS: number) => void;
  }

  /** Half an hour in the group, 3 km at 275 W, the sprint, then a minute and a half past the line. */
  async function race({ group = (t) => 205 + 25 * Math.sin(t / 40), sprintFromM, sprint, blownW, each }: Plan) {
    live.physics = true;
    live.zwift.draft = 0.35;
    await live.ready(flat(22_000));
    const engine: RaceEngine = live.start(22_000, undefined, { rider: RIDER });
    const startMs = live.nowMs;
    live.zwift.startRide(startMs);
    const { seen, each: follow } = live.follow();
    const said: (Omit<Heard, "beforeS"> & { atMs: number })[] = [];
    let sprintFromS: number | undefined;
    let blown = false;
    let worstM = 0;
    let reserveAtLine = 100;
    const power = (t: number) => {
      const toGoM = live.zwift.toGoM();
      if (toGoM === 0) return 90;
      blown ||= blownW !== undefined && engine.session.balanceJ <= 0;
      if (blown) return blownW ?? 0;
      if (toGoM > sprintFromM) return toGoM > 3000 ? group(t) : 275;
      return sprint(t - (sprintFromS ??= t));
    };
    await live.ride(() => seen.crossedMs !== undefined && live.nowMs > seen.crossedMs + 90_000, () => {
      follow();
      const toGoM = live.zwift.toGoM();
      each?.(seen.crossedMs === undefined ? 0 : (live.nowMs - seen.crossedMs) / 1000);
      if (toGoM > 0) {
        reserveAtLine = engine.session.balancePercent;
        if (toGoM < 1000) worstM = Math.max(worstM, live.errorM());
      }
      for (const a of engine.alerts.slice(said.length)) said.push({ rule: a.rule, text: a.text, toGoM, atMs: a.atMs });
    }, power);
    const heard: Heard[] = said.map(({ atMs, ...a }) => ({ ...a, beforeS: ((seen.crossedMs ?? 0) - atMs) / 1000 }));
    return { engine, seen, heard, worstM, reserveAtLine, raceS: ((seen.crossedMs ?? 0) - startMs) / 1000 };
  }

  /** The milestones are said at their distance, even at 60 km/h. */
  function expectMilestones(heard: readonly Heard[]) {
    const milestones = heard.filter((a) => a.rule.startsWith("to-go"));
    expect(milestones.map((a) => a.rule)).toEqual(["to-go-5km", "to-go-2km", "to-go-1km"]);
    for (const [i, km] of [5, 2, 1].entries()) expect(Math.abs((milestones[i] as Heard).toGoM - km * 1000)).toBeLessThan(HUD_TOLERANCE_M);
  }

  it("follows the last kilometre closely, and says nothing over the sprint nor once the line is crossed", async () => {
    const { engine, seen, heard, worstM, reserveAtLine } = await race({
      sprintFromM: 330,
      sprint: (s) => 950 - 12 * s,
      each: (afterS) => {
        // The rider gets off: the strap comes off and the trainer stops, long before the next write of the game's file.
        if (afterS < 30) return;
        delete sensorLinks.power;
        delete sensorLinks.hr;
      },
    });
    expect(worstM).toBeLessThan(30);
    expect(seen.maxStepM).toBeLessThan(MAX_STEP_M);
    expectFinishAtTheLine(seen);
    expectMilestones(heard);
    // The reserve went under 50 and 25 % meanwhile, which is what it is for.
    expect(reserveAtLine).toBeLessThan(25);
    expect(heard).toHaveLength(3);
    expect((await engine.ask("how many watts can I hold to the finish?")).quickText).not.toMatch(/finish/);
  });

  it("warns a sprint started too early, while easing off still helps", async () => {
    // 850 W from 700 m: the reserve is gone 300 m before the line, and the legs with it.
    const { heard, seen, reserveAtLine } = await race({ sprintFromM: 700, sprint: () => 850, blownW: 180 });
    expect(reserveAtLine).toBeLessThan(10);
    expectFinishAtTheLine(seen);
    expectMilestones(heard);
    const warning = heard.find((a) => a.rule.startsWith("reserve"));
    expect(warning?.text).toMatch(/^Reserve under 50%\. Stay under \d+ W to the finish\.$/);
    expect(warning?.toGoM).toBeGreaterThan(500);
  });

  it("warns a tired rider before the sprint, not over it", async () => {
    const attacks = (t: number) => (t < 1400 && t % 300 < 90 ? 300 : 205);
    const { heard, reserveAtLine } = await race({ group: attacks, sprintFromM: 300, sprint: (s) => 800 - 12 * s });
    expect(reserveAtLine).toBeLessThan(10);
    expectMilestones(heard);
    const last = heard.at(-1) as Heard;
    expect(last.rule).toBe("reserve-below-50");
    // The 25 and 10 % are crossed in the sprint.
    expect(last.beforeS).toBeGreaterThan(20);
  });

  it("holds without the game's files over the last 40 seconds, and declares the finish as soon as they come", async () => {
    let silentSinceMs: number | undefined;
    const { heard, seen, worstM, raceS } = await race({
      sprintFromM: 330,
      sprint: (s) => 950 - 12 * s,
      each: () => {
        if (live.zwift.toGoM() <= 330) silentSinceMs ??= live.nowMs;
        live.zwift.late = silentSinceMs !== undefined && live.nowMs < silentSinceMs + 40_000;
      },
    });
    expect(worstM).toBeLessThan(60);
    expect(heard).toHaveLength(3);
    expect(((seen.finishedMs ?? 0) - (silentSinceMs ?? 0)) / 1000).toBeLessThan(50);
    const { summary } = await live.finish();
    expect(Math.abs(summary.durationS - raceS)).toBeLessThanOrEqual(5);
  });
});

describe("the race kept once the line is crossed", () => {
  /** 6 km, a sprint, then four minutes of cool-down before the rider presses Finish. */
  async function raceThenCoolDown() {
    live.physics = true;
    live.zwift.draft = 0.35;
    live.heart = (power) => (power > 150 ? 165 : 110);
    const startMs = live.nowMs;
    live.zwift.startRide(startMs);
    const { seen, each } = live.follow();
    let joules = 0;
    let seconds = 0;
    await live.ride(() => seen.crossedMs !== undefined && live.nowMs > seen.crossedMs + 240_000, () => {
      each();
      if (seen.crossedMs !== undefined && live.nowMs > seen.crossedMs) return;
      joules += live.zwift.lastSample?.power ?? 0;
      seconds += 1;
    }, () => (seen.crossedMs !== undefined ? 100 : live.zwift.toGoM() < 330 ? 850 : 260));
    return { raceS: ((seen.crossedMs ?? 0) - startMs) / 1000, averageW: joules / seconds };
  }

  it("has its time, its power and its heart rate, without the cool-down", async () => {
    await live.ready(flat(6000));
    live.start(6000, undefined, { rider: RIDER });
    const { raceS, averageW } = await raceThenCoolDown();
    const race = await live.finish();
    expect(Math.abs(race.summary.durationS - raceS)).toBeLessThanOrEqual(2);
    expect(Math.abs((race.summary.avgPower ?? 0) - averageW)).toBeLessThanOrEqual(1);
    const image = raceImage(race, { ...NOTHING_PERSONAL, heartRate: true });
    expect(image.personal).toMatchObject([{ label: "Average heart rate", value: "165" }]);
    expect(Math.abs((image.power?.endS ?? 0) - raceS)).toBeLessThanOrEqual(10);
    // The curves of the review stop there too.
    expect((race.trace?.power.length ?? 0) * (race.trace?.stepS ?? 0)).toBeLessThanOrEqual(raceS + 10);
  });

  it("has its last metres too when the power only comes from the game's file, half a minute later", async () => {
    await live.ready(flat(6000));
    delete sensorLinks.power;
    delete sensorLinks.hr;
    live.start(6000, undefined, { rider: RIDER });
    const { raceS, averageW } = await raceThenCoolDown();
    const { summary } = await live.finish();
    expect(Math.abs(summary.durationS - raceS)).toBeLessThanOrEqual(2);
    expect(Math.abs((summary.avgPower ?? 0) - averageW)).toBeLessThanOrEqual(1);
  });

  it("is still that race when Borduro is reopened during the cool-down", async () => {
    await live.ready(flat(2000));
    live.start(2000);
    live.zwift.startRide(live.nowMs);
    const { seen, each } = live.follow();
    const startMs = live.nowMs;
    await live.ride(() => live.zwift.distanceM > 2300, each);
    await live.kill();
    await live.ride(() => live.zwift.distanceM > 2600, undefined, () => 100);
    await live.launch();
    await live.resume();
    await live.connectSensors();
    await live.ride(() => live.zwift.distanceM > 3000, undefined, () => 100);
    const { summary } = await live.finish();
    expect(Math.abs(summary.durationS - ((seen.crossedMs ?? 0) - startMs) / 1000)).toBeLessThanOrEqual(2);
    expect(summary).toMatchObject({ avgPower: 230, gapS: 0 });
  });

  it.each([
    { pressed: "Start, 45 s into the ride", penS: 0, atS: 45, join: false },
    { pressed: "Join, four minutes into the ride", penS: 0, atS: 240, join: true },
    { pressed: "Join, four minutes into the ride, one of them in the start pen", penS: 60, atS: 240, join: true },
  ])("shows on its image the time its distance took: $pressed", async ({ penS, atS, join }) => {
    live.physics = true;
    await live.ready(flat(6000));
    const rideStartMs = live.nowMs;
    live.zwift.startRide(rideStartMs);
    const { seen, each } = live.follow();
    await live.ride(() => seen.crossedMs !== undefined && live.nowMs > seen.crossedMs + 20_000, () => {
      each();
      if (!live.engine && live.nowMs >= rideStartMs + atS * 1000) live.start(6000, { kind: "sensors", ...(join && { fromRideStart: true }) }, { rider: RIDER });
    }, (t) => (t < penS ? 0 : 230));
    const { figures } = raceImage(await live.finish(), NOTHING_PERSONAL);
    expect(figures).toMatchObject([{ label: "Distance", value: "6.0" }, { label: "Time ridden" }, { label: "Average power", value: "230" }]);
    const [minutes = 0, seconds = 0] = (figures[1]?.value ?? "").split(":").map(Number);
    expect(Math.abs(minutes * 60 + seconds + penS - ((seen.crossedMs ?? 0) - rideStartMs) / 1000)).toBeLessThanOrEqual(2);
  });
});
