import { describe, expect, it } from "vitest";
import type { RouteKey } from "../src/race/course";
import {
  CORRECTION_RATE_M_PER_S,
  estimateFinish,
  FinishLine,
  finishRecord,
  lapEndM,
  lapsOf,
  learnedFinish,
  nominalFinishM,
  rideCheckpoints,
  rideMetresAt,
  type FinishRecord,
  type RideCheckpoints,
} from "../src/race/routeFinish";
import { parseRouteLog, progressOfRide, routeOfRide, type RouteProgressEvent } from "../src/race/routeLog";
import { forSeeds, Random } from "./fixtures/random";
import {
  clockMs,
  DOUCE_FRANCE_LOG,
  DOUCE_FRANCE_RIDE,
  DOUCE_FRANCE_START,
  KAPPA_QUEST_LOG,
  KAPPA_QUEST_RIDE,
  KAPPA_QUEST_START,
  samplesThrough,
} from "./fixtures/zwiftRouteLogs";

/** A ride read from a real excerpt: its route, its progress, and the ride file up to `untilClock`. */
function readRide(log: string, ride: [string, number][], start: string, date: [number, number, number], untilClock?: string) {
  const parsed = parseRouteLog(log);
  if (!parsed) throw new Error("no log");
  const [y, m, d] = date;
  const startMs = clockMs(y, m, d, start);
  const endMs = clockMs(y, m, d, (ride[ride.length - 1] as [string, number])[0]);
  const route = routeOfRide([parsed], startMs, endMs);
  if (!route) throw new Error("no route");
  const until = untilClock ? clockMs(y, m, d, untilClock) : endMs;
  const samples = samplesThrough(ride, startMs, y, m, d).filter((s) => startMs + s.t * 1000 <= until);
  const events = progressOfRide(parsed, route, startMs, until);
  const key: RouteKey = { name: route.name, ...(route.worldId !== undefined && { worldId: route.worldId }), routeM: route.routeM, leadinM: route.leadinM };
  return { key, events, checkpoints: rideCheckpoints(events, samples, startMs) };
}

const douce = (until?: string) => readRide(DOUCE_FRANCE_LOG, DOUCE_FRANCE_RIDE, DOUCE_FRANCE_START, [2026, 3, 14], until);
const kappa = (until?: string) => readRide(KAPPA_QUEST_LOG, KAPPA_QUEST_RIDE, KAPPA_QUEST_START, [2026, 3, 10], until);

describe("route progress in the game's log", () => {
  it("reads checkpoint 0, the start, the end of the lead-in, the checkpoints and the finish", () => {
    const { events } = douce();
    expect(events.map((e) => e.kind)).toEqual([
      "checkpoint0",
      "start",
      "leadin",
      ...Array(8).fill("checkpoint"),
      "complete",
      "checkpoint",
      "finish",
    ]);
    expect(events.find((e) => e.kind === "checkpoint")).toMatchObject({ k: 1, n: 232, name: "Douce France" });
    expect(events.find((e) => e.kind === "finish")?.name).toBe("Douce France");
  });

  it("maps them to ride metres through the ride file", () => {
    const { checkpoints } = douce();
    expect(checkpoints.n).toBe(232);
    expect(checkpoints.lastK).toBe(231);
    expect(checkpoints.anchorsM[0]).toBeCloseTo(849, 0);
    expect(checkpoints.anchorsM[99]).toBeCloseTo(10_957, 0);
    expect(checkpoints.anchorsM[2]).toBeNull();
    expect(checkpoints.completionsM).toEqual([24_293]);
  });

  it("leaves unmapped what the ride file does not reach yet", () => {
    const samples = [{ t: 0, distanceM: 0 }, { t: 10, distanceM: 100 }];
    expect(rideMetresAt(samples, 0, 5_000)).toBe(50);
    expect(rideMetresAt(samples, 0, 30_000)).toBeUndefined();
  });
});

describe("the checkpoints of a long ride", () => {
  type Sample = { t: number; distanceM?: number };
  const START = 1_750_000_000_000;

  /** The ride read from its start for one time. */
  function scan(samples: readonly Sample[], atMs: number): number | null {
    const t = (atMs - START) / 1000;
    let before: { t: number; d: number } | undefined;
    for (const s of samples) {
      if (s.distanceM === undefined || !Number.isFinite(s.distanceM)) continue;
      if (s.t <= t) before = { t: s.t, d: s.distanceM };
      else return before ? before.d + (s.distanceM - before.d) * ((t - before.t) / (s.t - before.t)) : null;
    }
    return before && t - before.t < 1 ? before.d : null;
  }

  /** `oddities` is the share of seconds with a hole, a clock set back or a distance left out. */
  function madeUp(random: Random, seconds: number, everyS: number, oddities: number) {
    const samples: Sample[] = [];
    let t = random.int(0, 3);
    let d = 0;
    for (let i = 0; i < seconds; i++) {
      samples.push({ t, ...(!random.chance(oddities) && { distanceM: random.chance(oddities / 10) ? NaN : Math.round(d * 100) / 100 }) });
      t += random.chance(oddities) ? random.int(-30, 60) : 1;
      d += 5 + 6 * random.next();
    }
    const n = Math.floor(seconds / everyS);
    const events: RouteProgressEvent[] = Array.from({ length: n }, (_, i) => ({
      atMs: START + ((i + 1) * everyS - 5 + (random.chance(oddities) ? random.int(-200, 200) : 0)) * 1000,
      kind: "checkpoint", k: i + 1, n,
    }));
    events.push({ atMs: START + (seconds - 1) * 1000, kind: "complete" }, { atMs: START + (seconds + 900) * 1000, kind: "complete" });
    return { samples, events };
  }

  const expected = (samples: readonly Sample[], events: readonly RouteProgressEvent[]) => ({
    anchorsM: events.filter((e) => e.kind === "checkpoint").map((e) => scan(samples, e.atMs)),
    completionsM: events.filter((e) => e.kind === "complete").map((e) => scan(samples, e.atMs)),
  });

  it("are where a reading of the whole ride for each of them puts them", async () => {
    const { samples, events } = madeUp(new Random(1), 3 * 3600, 15, 0.002);
    expect(rideCheckpoints(events, samples, START)).toMatchObject(expected(samples, events));
    await forSeeds(150, (random) => {
      const ride = madeUp(random, random.int(0, 300), random.int(1, 40), random.pick([0, 0.05, 0.3]));
      expect(rideCheckpoints(ride.events, ride.samples, START)).toMatchObject(expected(ride.samples, ride.events));
    });
  });

  it("are found in one reading of the ride, however many they are", () => {
    const { samples, events } = madeUp(new Random(2), 6 * 3600, 15, 0);
    let read = 0;
    const counted = samples.map(({ t, distanceM }) => ({ distanceM, get t() { read += 1; return t; } }));
    expect(rideCheckpoints(events, counted, START).anchorsM.filter((a) => a !== null)).toHaveLength(1440);
    expect(read).toBeLessThan(4 * samples.length);
  });
});

describe("the game's finish against lead-in + length", () => {
  it("is lead-in + length on Kappa Quest, 525 m earlier on Douce France", () => {
    const k = kappa();
    const kRecord = finishRecord(k.key, k.checkpoints) as FinishRecord;
    expect(nominalFinishM(k.key)).toBeCloseTo(12_381, 0);
    expect(kRecord.finishM).toBe(12_419);
    expect(kRecord.n).toBe(57);

    const d = douce();
    const dRecord = finishRecord(d.key, d.checkpoints) as FinishRecord;
    expect(nominalFinishM(d.key)).toBeCloseTo(24_818, 0);
    expect(dRecord.finishM).toBe(24_293);
  });
});

describe("first-lap projection", () => {
  const route = { name: "Test circuit", routeM: 10500, leadinM: 200 };
  const ride: RideCheckpoints = {
    n: 101, anchorsM: Array.from({ length: 81 }, (_, i) => 200 + i * 100),
    completionsM: [], completionsAtMs: [],
  };

  it("uses regular checkpoints late in the lap without declaring a finish", () => {
    expect(estimateFinish(route, ride, [])).toMatchObject({ basis: "projected", finishM: 10200, completions: 0 });
    const early = { ...ride, anchorsM: ride.anchorsM.slice(0, 70) };
    expect(estimateFinish(route, early, []).finishM).toBe(10700);
  });

  it("keeps the nominal finish for missing or uneven checkpoints", () => {
    for (const value of [null, 4500]) {
      const anchorsM = [...ride.anchorsM];
      anchorsM[40] = value;
      expect(estimateFinish(route, { ...ride, anchorsM }, []).basis).toBe("nominal");
    }
  });
});

describe("estimateFinish", () => {
  const record = finishRecord(douce().key, douce().checkpoints) as FinishRecord;

  it("keeps lead-in + length until the log says otherwise", () => {
    const { key, checkpoints } = douce("10:47:31");
    expect(estimateFinish(key, undefined, [])).toMatchObject({ basis: "nominal", finishM: nominalFinishM(key), completions: 0 });
    expect(estimateFinish(key, checkpoints, [])).toMatchObject({ basis: "nominal", checkpoint: { k: 150, n: 232 } });
  });

  it("takes the finish where the game logs it", () => {
    const { key, checkpoints } = douce();
    expect(estimateFinish(key, checkpoints, [])).toMatchObject({ basis: "complete", finishM: 24_293, completions: 1 });
  });

  it("lays an earlier ride's finish on this ride's checkpoints", () => {
    // The same road ridden again 40 m further along at every checkpoint (another start position).
    const { key, checkpoints } = douce("10:47:31");
    const shifted: RideCheckpoints = { ...checkpoints, anchorsM: checkpoints.anchorsM.map((a) => (a === null ? null : a + 40)) };
    const e = estimateFinish(key, shifted, [record]);
    expect(e.basis).toBe("learned");
    expect(e.finishM).toBeCloseTo(24_293 + 40, 0);
  });

  it("before any checkpoint, uses earlier rides with the same lead-in", () => {
    const { key } = douce();
    expect(estimateFinish(key, undefined, [record])).toMatchObject({ basis: "learned", finishM: 24_293 });
    expect(estimateFinish({ ...key, leadinM: 2000 }, undefined, [record]).basis).toBe("nominal");
  });

  it("ignores an earlier ride whose checkpoints are spaced otherwise (another road)", () => {
    const { key, checkpoints } = douce("10:47:31");
    const stretched: RideCheckpoints = { ...checkpoints, anchorsM: checkpoints.anchorsM.map((a) => (a === null ? null : a * 1.1)) };
    expect(estimateFinish(key, stretched, [record]).basis).toBe("nominal");
  });

  it("ignores a ride on another number of checkpoints, or a finish too far from lead-in + length", () => {
    const { key, checkpoints } = douce("10:47:31");
    expect(estimateFinish(key, checkpoints, [{ ...record, n: 200 }]).basis).toBe("nominal");
    expect(estimateFinish(key, checkpoints, [{ ...record, finishM: record.finishM + 5000 }]).basis).toBe("nominal");
  });
});

describe("a lap measured on the ride", () => {
  const circuit: RouteKey = { name: "Short circuit", routeM: 1500, leadinM: 300 };
  const ridden = (...completionsM: number[]): RideCheckpoints =>
    ({ n: 12, anchorsM: [], completionsM, completionsAtMs: completionsM.map((_, i) => i * 150_000) });

  it("keeps the route's length while the log's whole seconds explain the difference", () => {
    // The second line logged one second later than the first, at 36 km/h: ten more laps would add 100 m.
    const e = estimateFinish(circuit, ridden(1800, 3310), []);
    expect(lapEndM(circuit, e.finishM, 12, e.lapM)).toBe(1800 + 11 * 1500);
    expect(finishRecord(circuit, ridden(1800, 3310))?.lapM).toBeUndefined();
  });

  it("measures a lap that really differs from it, on one long lap or on several short ones", () => {
    const { key } = kappa();
    expect(estimateFinish(key, ridden(12_419, 21_485), []).lapM).toBe(9066);
    expect(estimateFinish(circuit, ridden(1800, 3304, 4808, 6312, 7816, 9320), []).lapM).toBe(1504);
  });
});

describe("learnedFinish (start screen)", () => {
  const route: RouteKey = { name: "Douce France", worldId: 10, routeM: 24_004.43, leadinM: 813.22 };
  const rec = (finishM: number, leadinM = 813): FinishRecord => ({ n: 232, leadinM, finishM, anchorsM: [] });

  it("uses earlier rides with the same lead-in when they agree", () => {
    expect(learnedFinish(route, [rec(24_293)])).toBe(24_293);
    expect(learnedFinish(route, [rec(24_293), rec(24_313)])).toBe(24_303);
    expect(learnedFinish(route, [rec(24_293), rec(24_600)])).toBeUndefined();
    expect(learnedFinish(route, [rec(24_293, 4000)])).toBeUndefined();
    expect(learnedFinish(route, [])).toBeUndefined();
  });
});

describe("lapsOf", () => {
  const route: RouteKey = { name: "Loop", routeM: 10_000, leadinM: 1000 };
  it("counts laps for a distance filled in from the route, not for the rider's own target", () => {
    expect(lapsOf(route, 11_000)).toBe(1);
    expect(lapsOf(route, 31_050)).toBe(3);
    expect(lapsOf(route, 10_500, 10_500)).toBe(1);
    expect(lapsOf(route, 25_000)).toBeUndefined();
    expect(lapsOf(route, 500)).toBeUndefined();
  });
});

describe("FinishLine", () => {
  const route: RouteKey = { name: "Douce France", worldId: 10, routeM: 24_004, leadinM: 813 };
  const nominal = nominalFinishM(route);
  const est = (finishM: number, completions = 0) => ({ finishM, nominalM: nominal, basis: "learned" as const, completions });

  it("moves the finish to the game's at a bounded rate, never in one jump", () => {
    const line = new FinishLine();
    expect(line.update(route, est(nominal - 525), nominal, 0).correctionM).toBe(0);
    const after4s = line.update(route, est(nominal - 525), nominal, 4000).correctionM;
    expect(after4s).toBeCloseTo(-4 * CORRECTION_RATE_M_PER_S, 6);
    expect(line.update(route, est(nominal - 525), nominal, 60_000).correctionM).toBe(-525);
  });

  it("ignores changes under 25 m, so two anchors cannot make it flicker", () => {
    const line = new FinishLine();
    line.update(route, est(nominal - 500), nominal, 0);
    line.update(route, est(nominal - 500), nominal, 60_000);
    expect(line.update(route, est(nominal - 510), nominal, 61_000).correctionM).toBe(-500);
    expect(line.update(route, est(nominal - 490), nominal, 62_000).correctionM).toBe(-500);
  });

  it("leaves a distance that is not made of laps of the route as typed", () => {
    const line = new FinishLine();
    line.update(route, est(nominal - 500), 40_000, 0);
    expect(line.update(route, est(nominal - 500), 40_000, 60_000)).toEqual({ correctionM: 0, finished: false });
  });

  it("keeps a manual correction: nothing from the log changes it afterwards", () => {
    const line = new FinishLine();
    line.update(route, est(nominal - 500), nominal, 0);
    line.update(route, est(nominal - 500), nominal, 10_000);
    line.freeze();
    expect(line.update(route, est(nominal - 100, 1), nominal, 60_000)).toEqual({ correctionM: -250, finished: false });
  });

  it("ends the race when the game logs its last lap complete", () => {
    const line = new FinishLine();
    const twoLaps = nominal + route.routeM;
    expect(line.update(route, est(nominal, 1), twoLaps, 0).finished).toBe(false);
    expect(line.update(route, est(nominal, 2), twoLaps, 1000).finished).toBe(true);
  });

  it("keeps the finish reached across a restart, until the rider corrects the distance", () => {
    const line = new FinishLine();
    expect(line.update(route, est(nominal, 1), nominal, 0).finished).toBe(true);
    const again = new FinishLine();
    again.restore(JSON.parse(JSON.stringify(line.snapshot())));
    expect(again.state()).toEqual({ correctionM: 0, finished: true });
    again.freeze();
    expect(again.state().finished).toBe(false);
  });
});
