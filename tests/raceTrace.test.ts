import { describe, expect, it } from "vitest";
import { RaceSession } from "../src/live/session";
import { followUp, isRaceTrace, TRACE_MAX_STEPS, TRACE_STEP_S, traceRows, TraceRecorder, type RaceTrace } from "../src/live/trace";

const model = { cp: 250, wPrime: 20_000 };

function curves(session: RaceSession, startS = 0): RaceTrace {
  const trace = session.trace.snapshot(startS, session.model.cp);
  if (!trace) throw new Error("No curves");
  return trace;
}

describe("curves of a race", () => {
  it("are undefined before any power", () => {
    const session = new RaceSession(model);
    session.addHr(140, 1);
    expect(session.trace.snapshot(0, 250)).toBeUndefined();
  });

  it("average power and heart rate, and keep the lowest reserve of each step", () => {
    const session = new RaceSession(model);
    for (let t = 100; t <= 110; t++) {
      session.addPower(t < 105 ? 200 : 450, t);
      session.addHr(t < 105 ? 140 : 150, t);
    }
    const trace = curves(session, 30);
    expect(trace).toMatchObject({ startS: 30, stepS: TRACE_STEP_S, cp: 250 });
    expect(trace.power.slice(0, 2)).toEqual([200, 450]);
    expect(trace.hr.slice(0, 2)).toEqual([140, 150]);
    // Five seconds at 200 W over critical power: 1000 J of 20 kJ.
    expect(trace.reserve.slice(0, 2)).toEqual([100, 95]);
    expect(isRaceTrace(JSON.parse(JSON.stringify(trace)))).toBe(true);
  });

  it("have the same lowest reserve as the summary", () => {
    const session = new RaceSession(model);
    for (let t = 0; t <= 600; t++) session.addPower(t % 90 < 30 ? 480 : 180, t);
    const lowest = Math.min(...curves(session).reserve.filter((v) => v !== null));
    expect(lowest).toBe(Math.round(session.summary().minBalancePercent));
  });

  it("leave a hole where the sensor dropped out", () => {
    const session = new RaceSession(model);
    for (let t = 0; t <= 60; t++) if (t < 20 || t > 40) session.addPower(220, t);
    const { power } = curves(session);
    expect(power[2]).toBe(220);
    expect(power.slice(4, 8)).toEqual([null, null, null, null]);
    expect(power[9]).toBe(220);
  });

  it("stay bounded on a long ride, with the same averages in longer steps", () => {
    const recorder = new TraceRecorder();
    const hours = 5 * 3600;
    for (let t = 1; t < hours; t++) recorder.addPower(t, t < hours / 2 ? 150 : 250, 1, 80);
    const trace = recorder.snapshot(0, 250);
    expect(trace?.power.length).toBeLessThanOrEqual(TRACE_MAX_STEPS);
    expect((trace?.power.length ?? 0) * (trace?.stepS ?? 0)).toBe(hours);
    expect(trace?.power[0]).toBe(150);
    expect(trace?.power.at(-1)).toBe(250);
  });

  it("carry on after a restart", () => {
    const first = new TraceRecorder();
    for (let t = 1; t < 60; t++) first.addPower(t, 200, 1, 90);
    const saved = first.snapshot(0, 250) as RaceTrace;
    const second = new TraceRecorder();
    second.restore(saved);
    expect(second.snapshot(0, 250)).toEqual(saved);
    second.addPower(80, 300, 1, 85);
    const after = second.snapshot(0, 250) as RaceTrace;
    expect(after.power.slice(0, 12)).toEqual(saved.power);
    expect(after.power.slice(12)).toEqual([null, null, null, null, 300]);
  });

  it("refuse damaged or oversized data", () => {
    const good: RaceTrace = { startS: 0, stepS: 5, cp: 250, power: [1], hr: [null], reserve: [100] };
    expect(isRaceTrace(good)).toBe(true);
    for (const bad of [undefined, null, {}, { ...good, stepS: 0 }, { ...good, hr: [] }, { ...good, power: ["1"] }, { ...good, cp: null }, { ...good, startS: 1e17 }, { ...good, power: [1e300] }]) {
      expect(isRaceTrace(bad)).toBe(false);
    }
    const long = Array.from({ length: TRACE_MAX_STEPS + 1 }, () => 1);
    expect(isRaceTrace({ ...good, power: long, hr: long, reserve: long })).toBe(false);
  });
});

describe("what followed a piece of advice", () => {
  const steps = 60;
  const trace: RaceTrace = {
    startS: 100, stepS: 5, cp: 250,
    power: Array.from({ length: steps }, (_, i) => (i <= 20 ? 200 : 300)),
    hr: Array.from({ length: steps }, () => null),
    reserve: Array.from({ length: steps }, (_, i) => 100 - i),
  };

  it("gives the average power and the reserve over the next two minutes", () => {
    // The first 5 s are still at 200 W.
    expect(followUp(trace, 200)).toEqual({ avgPower: 296, reserveFrom: 81, reserveTo: 57 });
  });

  it("covers the same two minutes on the coarse steps of a long ride", () => {
    const session = new RaceSession(model);
    // An attack of 40 s as soon as the coach has spoken, four hours into the ride: 250 W on average over two minutes.
    const adviceS = 14_401;
    for (let t = 0; t <= 5 * 3600; t++) session.addPower(t > adviceS && t <= adviceS + 40 ? 350 : 200, t);
    const long = curves(session);
    expect(long.stepS).toBe(40);
    // The reserve was full, and 4 kJ of 20 kJ went in the attack.
    expect(followUp(long, adviceS)).toEqual({ avgPower: 249, reserveFrom: 100, reserveTo: 84 });
  });

  it("says nothing before the curves, near the finish or over a dropout", () => {
    expect(followUp(trace, 50)).toBeUndefined();
    expect(followUp(trace, 100 + 40 * 5)).toBeUndefined();
    expect(followUp({ ...trace, power: trace.power.map((w, i) => (i > 22 && i < 34 ? null : w)) }, 200)).toBeUndefined();
  });
});

describe("table of the curves", () => {
  it("covers the race in about ten rows, on round times", () => {
    const n = 2841 / 5;
    const series = Array.from({ length: Math.ceil(n) }, () => 200);
    const rows = traceRows({ startS: 0, stepS: 5, cp: 250, power: series, hr: series.map(() => null), reserve: series });
    expect(rows).toHaveLength(10);
    expect(rows[1]).toEqual({ fromS: 300, toS: 600, avgPower: 200, avgHr: undefined, minReserve: 200 });
    expect(rows.at(-1)?.toS).toBe(2845);
  });
});
