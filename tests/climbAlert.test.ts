import { describe, expect, it } from "vitest";
import { AlertMonitor, CLIMB_FROM_M, CLIMB_KEEP_PERCENT, CLIMB_UNTIL_M, climbAheadRule, type AlertInput, type CoachAlert } from "../src/coach/alerts";
import type { CourseContext } from "../src/coach/ahead";
import type { LiveFacts } from "../src/coach/live";
import { DEFAULT_RIDE_PARAMS } from "../src/game/virtualSpeed";
import { buildCourse, type CourseProfile, type RouteKey } from "../src/race/course";
import { finishClock, maxPowerOnCourse } from "../src/race/timeToFinish";
import { finishAltitude, FINISH_ROUTE_M, LOOP_M, loopAltitude } from "./fixtures/syntheticCourse";

const model = { cp: 250, wPrime: 20_000 };
const road = { params: { ...DEFAULT_RIDE_PARAMS, riderKg: 72 }, speedRatio: 1.1 };
const freshPower: Partial<LiveFacts> = { powerW: 200, avg30sW: 200, avg3minW: 200, avg5minW: 200, hr: 140 };

/** A route already ridden once, known from its start to `knownM`. */
function ridden(altitude: (m: number) => number, routeM: number, knownM = routeM): CourseProfile {
  const route: RouteKey = { name: "Made Up", routeM, leadinM: 0 };
  const altM: number[] = [];
  for (let d = 0; d <= knownM; d += 20) altM.push(altitude(d));
  return buildCourse({ route }, [{ route, track: { fromM: 0, stepM: 20, altM } }]) as CourseProfile;
}

/** A 10 km loop, with a climb of 1.5 km at 5 % whose foot is at 3 km. */
const loop = ridden(loopAltitude, LOOP_M);
const FOOT_M = 3000;
const TOP_M = 4500;

interface Situation {
  pct?: number;
  live?: Partial<LiveFacts>;
  language?: "en" | "fr";
  profile?: CourseProfile;
  context?: Partial<CourseContext>;
  /** Race with its finish there, in ride metres; a ride without one. */
  finishM?: number;
  /** Nobody rides the race any more. */
  over?: boolean;
}

/** Rides along a course at 36 km/h, with a tick every half second as in the race window. */
class Ride {
  heard: (CoachAlert & { atM: number })[] = [];
  t = 0;
  busy = false;
  constructor(readonly monitor = new AlertMonitor()) {}

  ride(fromM: number, toM: number, s: Situation = {}): (CoachAlert & { atM: number })[] {
    const said: (CoachAlert & { atM: number })[] = [];
    for (let m = fromM; m < toM; m += 5, this.t += 0.5) {
      const input: AlertInput = {
        nowS: this.t,
        mode: s.finishM === undefined ? "ride" : "race",
        language: s.language ?? "en",
        model,
        balanceJ: ((s.pct ?? 100) / 100) * model.wPrime,
        live: { balancePercent: s.pct ?? 100, ...(s.live ?? freshPower) },
        ...(s.finishM !== undefined && { progress: { remainingM: s.finishM - m, speedKmh: 36 } }),
        ...(s.over && { over: true }),
        course: { profile: s.profile ?? loop, road, positionM: m, ...s.context },
      };
      const alert = this.monitor.tick(input, { busy: this.busy });
      if (alert) said.push({ ...alert, atM: m });
    }
    this.heard.push(...said);
    return said;
  }
}

/** The power that leaves the floor at the top of the loop's climb. */
const climbW = (pct: number) =>
  Math.round(maxPowerOnCourse(model, ((pct - CLIMB_KEEP_PERCENT) / 100) * model.wPrime, finishClock(loop, FOOT_M, TOP_M, road)!));

describe("climb ahead", () => {
  it("says it once, 800 m before the foot, with its length, its grade and the power to the top", () => {
    const r = new Ride();
    const said = r.ride(0, 6000);
    expect(said.map((a) => a.rule)).toEqual(["climb-ahead"]);
    expect(Math.abs(said[0]!.atM - (FOOT_M - CLIMB_FROM_M))).toBeLessThanOrEqual(40);
    expect(said[0]!.text).toBe(`Climb in 800 m: 1.5 km at 5%. You can hold ${climbW(100)} W to the top.`);
    expect(climbW(100)).toBeGreaterThan(model.cp);
  });

  it("speaks French", () => {
    expect(new Ride().ride(2000, 2500, { language: "fr" }).map((a) => a.text)).toEqual([
      `Montée dans 800 m : 1,5 km à 5 %. Tu peux tenir ${climbW(100)} W jusqu’en haut.`,
    ]);
  });

  it("really leaves a quarter of the reserve at the top, and offers critical power when there is less than that", () => {
    const seconds = finishClock(loop, FOOT_M, TOP_M, road)!(climbW(80));
    const leftJ = 0.8 * model.wPrime - (climbW(80) - model.cp) * seconds;
    expect(leftJ / model.wPrime).toBeCloseTo(CLIMB_KEEP_PERCENT / 100, 1);
    const tired = new Ride(new AlertMonitor([climbAheadRule()])).ride(2000, 2500, { pct: 15 });
    expect(tired[0]?.text).toContain("You can hold 250 W to the top.");
  });

  it("says it again on the next lap", () => {
    expect(new Ride().ride(0, 2 * LOOP_M).map((a) => Math.round(a.atM / 1000))).toEqual([2, 12]);
  });

  it("announces the climb that follows the one the rider is on", () => {
    // Two climbs of 1 km at 5 %, 600 m of descent between them: the second is announced from the first.
    const altitude = (m: number) => (m < 2000 ? 0 : m < 3000 ? 0.05 * (m - 2000) : m < 3600 ? 50 - 0.05 * (m - 3000) : 20 + 0.05 * (Math.min(m, 4600) - 3600));
    const said = new Ride().ride(0, 6000, { profile: ridden(altitude, 6000) });
    expect(said).toHaveLength(2);
    expect(said[1]!.atM).toBeGreaterThan(2000);
    expect(said[1]!.atM).toBeLessThan(3000);
  });

  it("is dropped when the rider is already at the foot, rather than said late", () => {
    const r = new Ride();
    r.busy = true;
    r.ride(2000, FOOT_M - CLIMB_UNTIL_M + 60);
    r.busy = false;
    expect(r.ride(FOOT_M - CLIMB_UNTIL_M + 60, 6000)).toEqual([]);
  });

  it("keeps to one alert every 90 seconds", () => {
    const r = new Ride();
    const first = r.ride(1900, 1950, { pct: 49 });
    expect(first.map((a) => a.rule)).toEqual(["reserve-below-50"]);
    const said = r.ride(1950, 3000, { pct: 49 });
    expect(said.map((a) => a.rule)).toEqual(["climb-ahead"]);
    // 90 s at 36 km/h after the first one: later than 800 m from the foot, and the distance said follows.
    expect(said[0]!.atM).toBe(2800);
    expect(said[0]!.text).toMatch(/^Climb in 200 m:/);
  });
});

describe("climb ahead: the power", () => {
  it("is left out without fresh power, or without the road model", () => {
    const plain = ["Climb in 800 m: 1.5 km at 5%."];
    const only = () => new Ride(new AlertMonitor([climbAheadRule()]));
    expect(only().ride(2000, 2500, { live: { hr: 140, lost: ["power"] } }).map((a) => a.text)).toEqual(plain);
    expect(only().ride(2000, 2500, { context: { road: undefined } }).map((a) => a.text)).toEqual(plain);
  });

  it("is the power to the line on a climb that ends at the finish", () => {
    const profile = ridden(finishAltitude, FINISH_ROUTE_M);
    const said = new Ride().ride(9000, 9400, { profile, finishM: FINISH_ROUTE_M });
    const watts = Math.round(maxPowerOnCourse(model, model.wPrime, finishClock(profile, said[0]!.atM, FINISH_ROUTE_M, road)!));
    expect(said.map((a) => a.text)).toEqual([`Climb in 800 m: 2 km at 4%. You can hold ${watts} W to the line.`]);
  });
});

describe("climb ahead: what it does not know", () => {
  it("stays silent on a profile whose passes disagree, or on an estimated position", () => {
    expect(new Ride().ride(0, 6000, { profile: { ...loop, confidence: "low" } })).toEqual([]);
    expect(new Ride().ride(0, 6000, { context: { estimated: true } })).toEqual([]);
  });

  it("stays silent once the rider has given the race up", () => {
    expect(new Ride().ride(2000, 2900, { finishM: 9000, over: true })).toEqual([]);
    expect(new Ride().ride(2000, 2900, { finishM: 9000 })).toHaveLength(1);
  });

  it("stays silent when the top lies beyond the known road: its length would be wrong", () => {
    expect(new Ride().ride(0, 3500, { profile: ridden(loopAltitude, LOOP_M, 4000) })).toEqual([]);
  });

  it("does so wherever the rider is on the 20 m grid of the profile", () => {
    // The earlier ride stopped 3 km up a climb whose foot is 6 km from the start.
    const profile = ridden((m) => 0.03 * Math.max(0, m - 6000), 20_000, 9000);
    expect(new Ride().ride(4000, 6500, { profile })).toEqual([]);
    expect(new Ride().ride(4000, 6500, { profile, finishM: 20_000 })).toEqual([]);
  });

  it("knows the top of a climb that ends the route, though the finish falls a little further", () => {
    // The game puts its finish up to 184 m past the route's length, on the same slope.
    for (const footM of [2500, 6000]) {
      const profile = ridden((m) => 0.06 * Math.max(0, m - footM), footM + 6000);
      for (const finishM of [undefined, footM + 6040, footM + 6184]) {
        const said = new Ride().ride(footM - 1500, footM, { profile, ...(finishM !== undefined && { finishM }) });
        expect(said.map((a) => a.text)).toEqual([expect.stringMatching(/^Climb in 800 m: 6 km at 6%\. You can hold \d+ W to the (line|top)\.$/)]);
      }
    }
  });

  it("ignores a climb after the finish, and counts only the part before it", () => {
    expect(new Ride(new AlertMonitor([climbAheadRule()])).ride(0, 2900, { finishM: 2900 })).toEqual([]);
    const cut = new Ride(new AlertMonitor([climbAheadRule()])).ride(2000, 2500, { finishM: 4000 });
    expect(cut[0]?.text).toMatch(/^Climb in 800 m: 1 km at 5%\. You can hold \d+ W to the line\.$/);
  });

  it("gives the whole length of a very long climb", () => {
    const long = ridden((m) => (m < 2000 ? 0 : 0.06 * (Math.min(m, 16_000) - 2000)), 17_000);
    expect(new Ride().ride(1000, 1500, { profile: long })[0]?.text).toMatch(/^Climb in 800 m: 14 km at 6%\./);
  });
});

describe("climb ahead: after a restart", () => {
  it("does not repeat a climb already announced, and starts again with a new ride file", () => {
    const before = new Ride();
    expect(before.ride(2000, 2400)).toHaveLength(1);
    const saved = JSON.parse(JSON.stringify(before.monitor.snapshot()));
    const after = new Ride();
    after.t = before.t;
    after.monitor.restore(saved);
    expect(after.ride(2400, 6000)).toEqual([]);
    expect(after.ride(0, 2500)).toHaveLength(1);
  });

  it("ignores a damaged memory", () => {
    const r = new Ride();
    r.monitor.restore({ heard: {}, rules: { "climb-ahead": "broken" } });
    expect(r.ride(2000, 2500)).toHaveLength(1);
  });
});
