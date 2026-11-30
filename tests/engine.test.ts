import { describe, expect, it } from "vitest";
import {
  fitCriticalPower,
  sustainablePower,
  timeToExhaustion,
} from "../src/engine/criticalPower";
import { WBalanceTracker } from "../src/engine/wBalance";
import { assessAttack } from "../src/engine/assessAttack";

const profile = { best5min: 330, best20min: 280 };

describe("fitCriticalPower", () => {
  it("retrouve cp et wPrime sur un cas calculable a la main", () => {
    // wPrime = (330 - 280) / (1/300 - 1/1200) = 20000 J ; cp = 280 - 20000/1200
    const model = fitCriticalPower(profile);
    expect(model.wPrime).toBeCloseTo(20000, 0);
    expect(model.cp).toBeCloseTo(263.333, 2);
  });

  it("reproduit les deux efforts qui ont servi a l'estimer", () => {
    const model = fitCriticalPower(profile);
    expect(sustainablePower(model, 300)).toBeCloseTo(330, 3);
    expect(sustainablePower(model, 1200)).toBeCloseTo(280, 3);
  });

  it("refuse un profil incoherent", () => {
    expect(() => fitCriticalPower({ best5min: 250, best20min: 280 })).toThrow();
    expect(() => fitCriticalPower({ best5min: 330, best20min: 0 })).toThrow();
  });
});

describe("timeToExhaustion", () => {
  const model = fitCriticalPower(profile);

  it("donne 200 s a cp + 100 W", () => {
    expect(timeToExhaustion(model, model.cp + 100)).toBeCloseTo(200, 3);
  });

  it("est infini a ou sous cp", () => {
    expect(timeToExhaustion(model, model.cp)).toBe(Number.POSITIVE_INFINITY);
    expect(timeToExhaustion(model, 100)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("WBalanceTracker", () => {
  const model = fitCriticalPower(profile);

  it("reste pleine a cp", () => {
    const tracker = new WBalanceTracker(model);
    for (let i = 0; i < 300; i++) tracker.update(model.cp, 1);
    expect(tracker.remaining).toBeCloseTo(model.wPrime, 3);
  });

  it("se vide de moitie apres 100 s a cp + 100 W", () => {
    const tracker = new WBalanceTracker(model);
    for (let i = 0; i < 100; i++) tracker.update(model.cp + 100, 1);
    expect(tracker.remaining).toBeCloseTo(10000, 3);
    expect(tracker.percent).toBeCloseTo(50, 3);
  });

  it("devient nulle apres 200 s a cp + 100 W", () => {
    const tracker = new WBalanceTracker(model);
    for (let i = 0; i < 200; i++) tracker.update(model.cp + 100, 1);
    expect(tracker.remaining).toBeCloseTo(0, 3);
  });

  it("se recharge sous cp, sans depasser wPrime", () => {
    const tracker = new WBalanceTracker(model);
    for (let i = 0; i < 100; i++) tracker.update(model.cp + 100, 1);
    const afterEffort = tracker.remaining;
    for (let i = 0; i < 600; i++) tracker.update(100, 1);
    expect(tracker.remaining).toBeGreaterThan(afterEffort);
    expect(tracker.remaining).toBeLessThanOrEqual(model.wPrime);
  });

  it("ignore un pas de temps nul ou negatif", () => {
    const tracker = new WBalanceTracker(model);
    tracker.update(model.cp + 200, 0);
    tracker.update(model.cp + 200, -5);
    expect(tracker.remaining).toBe(model.wPrime);
  });
});

describe("assessAttack", () => {
  const model = fitCriticalPower(profile);

  it("tient 100 s a cp + 100 W avec 10 000 J de reserve", () => {
    const result = assessAttack({
      model,
      balanceJ: 10000,
      targetPower: model.cp + 100,
      remainingS: 60,
    });
    expect(result.maxSeconds).toBeCloseTo(100, 3);
    expect(result.holdsToFinish).toBe(true);
  });

  it("ne tient pas jusqu'a l'arrivee si il reste trop longtemps", () => {
    const result = assessAttack({
      model,
      balanceJ: 10000,
      targetPower: model.cp + 100,
      remainingS: 150,
    });
    expect(result.holdsToFinish).toBe(false);
    expect(result.maxPowerToFinish).toBeCloseTo(model.cp + 10000 / 150, 3);
  });

  it("traite une reserve negative comme vide", () => {
    const result = assessAttack({
      model,
      balanceJ: -500,
      targetPower: model.cp + 50,
      remainingS: 30,
    });
    expect(result.maxSeconds).toBe(0);
    expect(result.holdsToFinish).toBe(false);
  });

  it("n'est pas limitee a une puissance sous cp", () => {
    const result = assessAttack({
      model,
      balanceJ: 0,
      targetPower: model.cp - 10,
      remainingS: 600,
    });
    expect(result.maxSeconds).toBe(Number.POSITIVE_INFINITY);
    expect(result.holdsToFinish).toBe(true);
  });

  it("refuse un temps restant nul", () => {
    expect(() =>
      assessAttack({ model, balanceJ: 1000, targetPower: 300, remainingS: 0 }),
    ).toThrow();
  });
});
