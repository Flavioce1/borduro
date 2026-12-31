import { describe, expect, it } from "vitest";
import { RaceSession } from "../src/live/session";
import { LIMITS, NEGATIVE_POWER_TOLERANCE_W } from "../src/sensors/liveReadings";

const model = { cp: 200, wPrime: 20000 };

describe("RaceSession", () => {
  it("depletes W′ above CP (300 W for 100 s = 10,000 J)", () => {
    const s = new RaceSession(model);
    for (let t = 0; t <= 100; t++) s.addPower(300, t);
    expect(s.balanceJ).toBeCloseTo(10000);
    expect(s.balancePercent).toBeCloseTo(50);
  });

  it("computes a time-weighted 30 s average", () => {
    const s = new RaceSession(model);
    for (let t = 0; t <= 60; t++) s.addPower(t <= 30 ? 100 : 400, t);
    expect(s.average(30)).toBeCloseTo(400);
    expect(s.average(60)).toBeCloseTo(250);
  });

  it("does not make up an average without enough samples", () => {
    const s = new RaceSession(model);
    for (let t = 0; t <= 10; t++) s.addPower(250, t);
    expect(s.average(30)).toBeUndefined();
  });

  it("counts a sensor gap without touching W′ balance", () => {
    const s = new RaceSession(model);
    s.addPower(300, 0);
    s.addPower(300, 1);
    const before = s.balanceJ;
    s.addPower(300, 21); // 20 s without a sample
    expect(s.gapS).toBe(20);
    expect(s.balanceJ).toBe(before);
  });

  it("counts the time between two powers read on a game's screen at the mean of both, up to 10 s", () => {
    const s = new RaceSession(model);
    for (let t = 0; t <= 30; t++) s.addPower(300, t, true);
    // Pictures that cannot be read: 6 s without a number.
    s.addPower(400, 36, true);
    expect(s.gapS).toBe(0);
    expect(s.balanceJ).toBeCloseTo(model.wPrime - 30 * 100 - 6 * 150);
    expect(s.average(30)).toBeCloseTo((24 * 300 + 6 * 350) / 30);
    // The curves of the review have no hole there either.
    expect(s.trace.snapshot(0, 200)?.power).not.toContain(null);
    // Longer, nobody knows what the rider did: it stays a gap, as with a sensor.
    s.addPower(400, 47, true);
    expect(s.gapS).toBe(11);
    expect(s.balanceJ).toBeCloseTo(model.wPrime - 30 * 100 - 6 * 150);
  });

  it("leaves out more than 3 s without a sensor's sample, whatever was read on screen before", () => {
    const s = new RaceSession(model);
    s.addPower(300, 0, true);
    s.addPower(300, 1, true);
    s.addPower(300, 5);
    expect(s.gapS).toBe(4);
    s.addPower(300, 8);
    expect(s.gapS).toBe(4);
    expect(s.balanceJ).toBeCloseTo(model.wPrime - 4 * 100);
  });

  it("ignores non-finite, strongly negative, and implausible power samples", () => {
    const s = new RaceSession(model);
    for (let t = 0; t <= 30; t++) s.addPower(250, t);
    const balanceBefore = s.balanceJ;
    const summaryBefore = s.summary();
    const avgBefore = s.average(30);

    const outliers = [NaN, Infinity, -Infinity, NEGATIVE_POWER_TOLERANCE_W - 1, -300, LIMITS.power.max + 1, 4000, 32767];
    outliers.forEach((watts, i) => s.addPower(watts, 31 + i));

    expect(s.balanceJ).toBe(balanceBefore);
    expect(s.summary()).toEqual(summaryBefore);
    expect(s.average(30)).toBe(avgBefore);
    expect(s.elapsedS).toBe(30);
    expect(s.gapS).toBe(0);

    // Next valid sample after > MAX_STEP_S of glitches is still counted as a gap.
    s.addPower(250, 31 + outliers.length);
    expect(s.balanceJ).toBe(balanceBefore);
    expect(s.gapS).toBe(outliers.length + 1);
    expect(s.summary().avgPower).toBeCloseTo(250);
  });

  it("recovers W′ as at 0 W when the sensor sends slightly negative power", () => {
    const afterEffort = (coastingW: number) => {
      const s = new RaceSession(model);
      for (let t = 0; t <= 100; t++) s.addPower(300, t);
      const before = s.balanceJ;
      for (let t = 101; t <= 220; t++) s.addPower(coastingW, t); // 2 minutes
      return { before, balanceJ: s.balanceJ, summary: s.summary(), avg30s: s.average(30) };
    };
    const coasting = afterEffort(-2);
    expect(coasting.balanceJ).toBeGreaterThan(coasting.before);
    expect(coasting.summary.gapS).toBe(0);
    expect(coasting.avg30s).toBe(0);
    expect(coasting).toEqual(afterEffort(0));
    expect(afterEffort(NEGATIVE_POWER_TOLERANCE_W)).toEqual(afterEffort(0));
  });

  it("does not start the session clock on an implausible first sample", () => {
    const s = new RaceSession(model);
    s.addPower(32767, 0);
    expect(s.elapsedS).toBe(0);
    expect(s.snapshot().lastT).toBeUndefined();
    s.addPower(200, 10);
    expect(s.elapsedS).toBe(0);
    expect(s.gapS).toBe(0);
    expect(s.balanceJ).toBe(model.wPrime);
  });

  it("treats a single glitch frame as a missing sample for the next valid reading", () => {
    const s = new RaceSession(model);
    s.addPower(300, 0);
    s.addPower(4000, 1);
    s.addPower(300, 2);
    expect(s.balanceJ).toBeCloseTo(19800);
    expect(s.summary().avgPower).toBeCloseTo(300);
    expect(s.gapS).toBe(0);
  });

  it("accepts power values at the LIMITS.power bounds", () => {
    const s = new RaceSession(model);
    s.addPower(LIMITS.power.min, 0);
    s.addPower(LIMITS.power.min, 1);
    s.addPower(LIMITS.power.max, 2);
    expect(s.balanceJ).toBeCloseTo(model.wPrime - (LIMITS.power.max - model.cp));
    // The lowest accepted power counts as 0 W.
    expect(s.summary().avgPower).toBeCloseTo(LIMITS.power.max / 2);
  });

  it("summarizes the race", () => {
    const s = new RaceSession(model);
    for (let t = 0; t <= 100; t++) s.addPower(300, t);
    const r = s.summary();
    expect(r.durationS).toBe(100);
    expect(r.avgPower).toBeCloseTo(300);
    expect(r.minBalancePercent).toBeCloseTo(50);
  });
});
