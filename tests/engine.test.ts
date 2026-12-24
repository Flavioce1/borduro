import { describe, expect, it } from "vitest";
import {
  fitCriticalPower,
  profileDoubt,
  sustainablePower,
  timeToExhaustion,
} from "../src/engine/criticalPower";
import { WBalanceTracker } from "../src/engine/wBalance";
import { assessAttack } from "../src/engine/assessAttack";

const profile = { best5min: 330, best20min: 280 };

describe("profileDoubt", () => {
  const doubt = (best5min: number, best20min: number) => profileDoubt(fitCriticalPower({ best5min, best20min }));

  it("trusts ordinary riders, from a beginner to a sprinter", () => {
    expect(doubt(200, 165)).toBeUndefined();
    expect(doubt(330, 280)).toBeUndefined();
    expect(doubt(450, 360)).toBeUndefined();
  });

  it("names the effort missing from the rides", () => {
    expect(doubt(205, 200)).toBe("short-effort");
    expect(doubt(600, 200)).toBe("long-effort");
  });
});

describe("fitCriticalPower", () => {
  it("recovers cp and wPrime on a case worked out by hand", () => {
    // wPrime = (330 - 280) / (1/300 - 1/1200) = 20000 J; cp = 280 - 20000/1200
    const model = fitCriticalPower(profile);
    expect(model.wPrime).toBeCloseTo(20000, 0);
    expect(model.cp).toBeCloseTo(263.333, 2);
  });

  it("reproduces the two efforts it was fitted from", () => {
    const model = fitCriticalPower(profile);
    expect(sustainablePower(model, 300)).toBeCloseTo(330, 3);
    expect(sustainablePower(model, 1200)).toBeCloseTo(280, 3);
  });

  it("rejects an inconsistent profile", () => {
    expect(() => fitCriticalPower({ best5min: 250, best20min: 280 })).toThrow();
    expect(() => fitCriticalPower({ best5min: 330, best20min: 0 })).toThrow();
  });
});

describe("timeToExhaustion", () => {
  const model = fitCriticalPower(profile);

  it("gives 200 s at cp + 100 W", () => {
    expect(timeToExhaustion(model, model.cp + 100)).toBeCloseTo(200, 3);
  });

  it("is infinite at or below cp", () => {
    expect(timeToExhaustion(model, model.cp)).toBe(Number.POSITIVE_INFINITY);
    expect(timeToExhaustion(model, 100)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("WBalanceTracker", () => {
  const model = fitCriticalPower(profile);

  it("stays full at cp", () => {
    const tracker = new WBalanceTracker(model);
    for (let i = 0; i < 300; i++) tracker.update(model.cp, 1);
    expect(tracker.remaining).toBeCloseTo(model.wPrime, 3);
  });

  it("is half depleted after 100 s at cp + 100 W", () => {
    const tracker = new WBalanceTracker(model);
    for (let i = 0; i < 100; i++) tracker.update(model.cp + 100, 1);
    expect(tracker.remaining).toBeCloseTo(10000, 3);
    expect(tracker.percent).toBeCloseTo(50, 3);
  });

  it("reaches zero after 200 s at cp + 100 W", () => {
    const tracker = new WBalanceTracker(model);
    for (let i = 0; i < 200; i++) tracker.update(model.cp + 100, 1);
    expect(tracker.remaining).toBeCloseTo(0, 3);
  });

  it("recovers below cp without exceeding wPrime", () => {
    const tracker = new WBalanceTracker(model);
    for (let i = 0; i < 100; i++) tracker.update(model.cp + 100, 1);
    const afterEffort = tracker.remaining;
    for (let i = 0; i < 600; i++) tracker.update(100, 1);
    expect(tracker.remaining).toBeGreaterThan(afterEffort);
    expect(tracker.remaining).toBeLessThanOrEqual(model.wPrime);
  });

  it("gives nothing back at cp once the reserve is started", () => {
    const tracker = new WBalanceTracker(model);
    for (let i = 0; i < 100; i++) tracker.update(model.cp + 100, 1);
    for (let i = 0; i < 1200; i++) tracker.update(model.cp, 1);
    expect(tracker.percent).toBeCloseTo(50, 3);
  });

  it("recovers with τ = W′ / (cp − power), whatever the length of the step", () => {
    const inOneStep = new WBalanceTracker(model);
    const bySecond = new WBalanceTracker(model);
    for (const t of [inOneStep, bySecond]) t.restore(0);
    const tau = model.wPrime / 100;
    inOneStep.update(model.cp - 100, tau);
    for (let i = 0; i < tau; i++) bySecond.update(model.cp - 100, 1);
    expect(inOneStep.percent).toBeCloseTo(100 * (1 - Math.exp(-1)), 6);
    expect(bySecond.percent).toBeCloseTo(inOneStep.percent, 6);
  });

  it("ignores a zero or negative time step", () => {
    const tracker = new WBalanceTracker(model);
    tracker.update(model.cp + 200, 0);
    tracker.update(model.cp + 200, -5);
    expect(tracker.remaining).toBe(model.wPrime);
  });
});

describe("assessAttack", () => {
  const model = fitCriticalPower(profile);

  it("holds 100 s at cp + 100 W with 10,000 J of W′ left", () => {
    const result = assessAttack({
      model,
      balanceJ: 10000,
      targetPower: model.cp + 100,
      remainingS: 60,
    });
    expect(result.maxSeconds).toBeCloseTo(100, 3);
    expect(result.holdsToFinish).toBe(true);
  });

  it("does not hold to the finish when too much time remains", () => {
    const result = assessAttack({
      model,
      balanceJ: 10000,
      targetPower: model.cp + 100,
      remainingS: 150,
    });
    expect(result.holdsToFinish).toBe(false);
    expect(result.maxPowerToFinish).toBeCloseTo(model.cp + 10000 / 150, 3);
  });

  it("treats a negative W′ balance as empty", () => {
    const result = assessAttack({
      model,
      balanceJ: -500,
      targetPower: model.cp + 50,
      remainingS: 30,
    });
    expect(result.maxSeconds).toBe(0);
    expect(result.holdsToFinish).toBe(false);
  });

  it("has no time limit below cp", () => {
    const result = assessAttack({
      model,
      balanceJ: 0,
      targetPower: model.cp - 10,
      remainingS: 600,
    });
    expect(result.maxSeconds).toBe(Number.POSITIVE_INFINITY);
    expect(result.holdsToFinish).toBe(true);
  });

  it("rejects a zero remaining time", () => {
    expect(() =>
      assessAttack({ model, balanceJ: 1000, targetPower: 300, remainingS: 0 }),
    ).toThrow();
  });
});
