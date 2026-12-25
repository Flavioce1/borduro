import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RaceEngine } from "../app/renderer/src/race/engine";
import { RaceSession } from "../src/live/session";
import { expectFinishAtTheLine, HUD_TOLERANCE_M, LiveRace, MAX_STEP_M, MODEL, RIDER } from "./fixtures/liveRace";
import type { SimRoute } from "./fixtures/liveZwift";
import { lengthOf, relief, type Stretch } from "./fixtures/relief";

/**
 * Short criteriums against the simulated Zwift (tests/fixtures/liveZwift.ts): a hard start, a kicker attacked at each
 * lap, no power at all on the way down, a sprint to the last pass of the line. Half an hour where everything comes back
 * every two or three minutes: the line that is not the finish yet, the climb, the reserve that empties and refills.
 */

vi.mock("../app/renderer/src/ble/sensors", () => import("./fixtures/sensorLinks"));

vi.setConfig({ testTimeout: 30_000 });

let live: LiveRace;
beforeEach(() => {
  live = new LiveRace(new Date(2026, 2, 14, 18, 0, 0).getTime());
});
afterEach(() => live.close());

type Circuit = SimRoute & { altitude: (rideM: number) => number };

function circuit(name: string, leadinM: number, lap: readonly Stretch[]): Circuit {
  const routeM = lengthOf(lap);
  const altitude = relief(lap, 10);
  return { name, leadinM, routeM, firstFinishM: leadinM + routeM, checkpoints: 20, altitude: (m) => altitude(m < leadinM ? 0 : (m - leadinM) % routeM) };
}

/** One race followed second by second: what the rider does, what the app shows, and what the coach says meanwhile. */
class FollowedRace {
  /** The alerts, with where the rider was and how hard they rode when each was said. */
  readonly said: { rule: string; text: string; rideM: number; toGoM: number; watts: number }[] = [];
  /** The reserve of someone who would have ridden the same watts, second by second. */
  readonly reference = new RaceSession(MODEL);
  readonly seen;
  /** Largest gap with the game's display, once the first ride file is there. */
  worstM = 0;
  private readonly each;
  private seconds = 0;

  constructor(private readonly route: Circuit, private readonly laps: number, private readonly rider: { kickerW: number; easyW: number }) {
    ({ seen: this.seen, each: this.each } = live.follow(laps));
  }

  rideTo(rideM: number): Promise<void> {
    return live.ride(() => live.zwift.distanceM > rideM, () => this.look(), () => this.power());
  }

  private power(): number {
    const { distanceM } = live.zwift;
    const toGoM = live.zwift.toGoM(this.laps);
    if (toGoM === 0) return 100;
    if (this.seconds < 60) return 430;
    const gradePct = (this.route.altitude(distanceM + 5) - this.route.altitude(distanceM - 5)) * 10;
    if (gradePct < -2) return 0;
    // The last kilometre in the wheels, then the sprint.
    if (toGoM < 1000) return toGoM < 300 ? 600 : 200;
    return gradePct > 2 ? this.rider.kickerW : this.rider.easyW;
  }

  private look(): void {
    this.each();
    const { distanceM: rideM, lastSample } = live.zwift;
    const toGoM = live.zwift.toGoM(this.laps);
    const watts = lastSample?.power ?? 0;
    this.reference.addPower(watts, this.seconds++);
    if (toGoM > 0 && Number.isFinite(live.remainingM)) this.worstM = Math.max(this.worstM, live.errorM(this.laps));
    for (const a of live.engine?.alerts.slice(this.said.length) ?? []) this.said.push({ rule: a.rule, text: a.text, rideM, toGoM, watts });
  }

  /** What an alert is worth in such a race, whatever the lap. */
  expectUsefulAlerts(): void {
    const of = (rule: string) => this.said.filter((a) => a.rule.startsWith(rule));
    expect(of("to-go").map((a) => a.rule)).toEqual(["to-go-5km", "to-go-2km", "to-go-1km"]);
    // Said late behind another alert, a milestone still gives the distance there is.
    for (const a of of("to-go")) expect(Math.abs(Number.parseFloat(a.text) * 1000 - a.toGoM), a.text).toBeLessThan(0.05 * a.toGoM + HUD_TOLERANCE_M);
    // "You can go again" is for a rider who recovers, not for one in full attack.
    for (const a of of("reserve-back")) expect(a.watts).toBeLessThan(MODEL.cp);
    // Nobody talks to a rider who sprints to the line, nor more than once a minute over the race.
    expect(this.said.filter((a) => a.toGoM < 100)).toEqual([]);
    expect(this.said.length).toBeLessThanOrEqual(this.seconds / 60);
  }
}

describe("a short criterium", () => {
  it("is followed lap after lap on a circuit already ridden, up to the last pass of the line", async () => {
    const LAPS = 7;
    const route = circuit("Made-up Crit", 300, [[900, 0], [400, 6], [200, 0], [400, -6], [300, 0]]);
    const footM = (lap: number) => route.leadinM + (lap - 1) * route.routeM + 900;
    await live.ready(route);
    // Four quiet laps, to learn the road and the finish.
    live.zwift.startRide(live.nowMs);
    await live.ride(() => live.zwift.distanceM > route.firstFinishM + 3 * route.routeM + 300);
    live.zwift.saveRide(live.nowMs);
    await live.wait(300);
    live.zwift.chooseRoute(route, live.nowMs);
    await live.wait(10);

    live.physics = true;
    live.start(15_700, undefined, { rider: RIDER });
    live.zwift.startRide(live.nowMs);
    const race = new FollowedRace(route, LAPS, { kickerW: 420, easyW: 225 });
    await race.rideTo(footM(3) + 260);
    // Half a minute into the third attack: how long the reserve lasts, to the second or so.
    const engine = live.engine as RaceEngine;
    const { quickText } = await engine.ask("how long can I hold this?");
    const [, watts, leftS] = (/^No: (\d+) W empties your reserve in (\d+) s/.exec(quickText) ?? []).map(Number);
    expect(watts, quickText).toBe(420);
    expect(Math.abs((leftS as number) - race.reference.balanceJ / (420 - MODEL.cp))).toBeLessThan(2);
    await race.rideTo(route.leadinM + LAPS * route.routeM + 300);

    expect(race.worstM).toBeLessThan(HUD_TOLERANCE_M);
    expect(race.seen.maxStepM).toBeLessThan(MAX_STEP_M);
    expectFinishAtTheLine(race.seen);
    expect(Math.abs(engine.session.balancePercent - race.reference.balancePercent)).toBeLessThan(1);

    race.expectUsefulAlerts();
    // The kicker is announced once a lap, from where the rider is.
    const kickers = race.said.filter((a) => a.rule === "climb-ahead");
    const lapOf = (rideM: number) => Math.floor((rideM - route.leadinM) / route.routeM) + 1;
    expect(kickers.length).toBeGreaterThanOrEqual(LAPS - 2);
    expect(new Set(kickers.map((a) => lapOf(a.rideM))).size).toBe(kickers.length);
    for (const a of kickers) expect(Math.abs(Number(/^Climb in (\d+) m/.exec(a.text)?.[1]) - (footM(lapOf(a.rideM)) - a.rideM)), a.text).toBeLessThan(100);

    const { road, trace } = await live.finish();
    expect(Math.abs((road?.distanceM ?? 0) - 15_700)).toBeLessThan(HUD_TOLERANCE_M);
    const up = (road?.altM ?? []).map((alt) => (alt ?? Number.NaN) > 22);
    // Every lap is in the relief, and the hard start in the curve.
    expect(up.filter((high, i) => high && up[i - 1] === false)).toHaveLength(LAPS);
    expect(road?.altM).not.toContain(null);
    expect(Math.min(...(trace?.power.slice(0, 11) as number[]))).toBe(430);
  });

  it("finds the last of ten laps never ridden before, from a distance typed 100 m short", async () => {
    const LAPS = 10;
    const route = circuit("Made-up Short Crit", 200, [[750, 0], [300, 7], [100, 0], [350, -6], [300, 0]]);
    await live.ready(route);
    live.physics = true;
    // 200 m of lead-in and 10 laps of 1.8 km make 18.2 km.
    live.start(18_100, undefined, { rider: RIDER });
    live.zwift.startRide(live.nowMs);
    const race = new FollowedRace(route, LAPS, { kickerW: 480, easyW: 120 });
    await race.rideTo(route.firstFinishM);
    // Nothing more can be known before the game logs a first lap.
    expect(race.worstM).toBeLessThan(100 + HUD_TOLERANCE_M);
    expect(race.said.map((a) => a.rule)).not.toContain("climb-ahead");
    await race.rideTo(route.firstFinishM + 200);
    race.worstM = 0;
    await race.rideTo(route.leadinM + LAPS * route.routeM + 300);

    expect(race.worstM).toBeLessThan(HUD_TOLERANCE_M);
    expect(race.seen.maxStepM).toBeLessThan(MAX_STEP_M);
    expectFinishAtTheLine(race.seen);
    race.expectUsefulAlerts();
    expect(race.said.map((a) => a.rule)).toContain("climb-ahead");
    const { road } = await live.finish();
    expect(Math.abs((road?.distanceM ?? 0) - 18_200)).toBeLessThan(HUD_TOLERANCE_M);
    expect(road?.altM).not.toContain(null);
  });
});
