import { describe, expect, it } from "vitest";
import { decideHold, decideHorizon } from "../src/coach/hold";
import { assessAttack } from "../src/engine/assessAttack";
import { fitCriticalPower, sustainablePower, type CriticalPowerModel } from "../src/engine/criticalPower";
import { longEffortCap, longEffortSeconds } from "../src/engine/longEfforts";
import { maxPowerFor } from "../src/engine/shortEfforts";
import { WBalanceTracker } from "../src/engine/wBalance";
import { maxPowerOnCourse } from "../src/race/timeToFinish";

/**
 * The models against published measurements (docs/PHYSIOLOGY.md). They are not expected to be exact: these tests hold
 * the size of the error the page states, so that a change of formula shows.
 */

/** W′ balance, in percent, after `seconds` of intervals: `onS` at `onW`, `offS` at `offW`. */
function afterIntervals(model: CriticalPowerModel, onW: number, onS: number, offW: number, offS: number, seconds: number): number {
  const tracker = new WBalanceTracker(model);
  for (let t = 0; t < seconds; t++) tracker.update(t % (onS + offS) < onS ? onW : offW, 1);
  return tracker.percent;
}

const mean = (values: readonly number[]) => values.reduce((a, b) => a + b, 0) / values.length;

describe("W′ balance when real riders gave up", () => {
  it("is near zero after 20 s / 10 s intervals to exhaustion (Welburn et al. 2025, table 2, 13 cyclists)", () => {
    // CP (W), W′ (kJ), watts under CP while recovering, seconds until they stopped.
    const riders = [
      [306, 21.1, 183, 768], [264, 22.6, 123, 740], [315, 22.1, 142, 1444], [272, 28.1, 154, 769], [298, 24.5, 121, 1070],
      [317, 24.0, 134, 1127], [325, 25.4, 148, 978], [195, 13.7, 79, 1603], [268, 28.6, 95, 697], [245, 12.0, 127, 1274],
      [187, 8.6, 123, 678], [301, 16.1, 143, 1100], [198, 24.7, 96, 534],
    ] as const;
    const left = riders.map(([cp, kJ, under, seconds]) => {
      const model = { cp, wPrime: kJ * 1000 };
      const sixMinW = sustainablePower(model, 360);
      return afterIntervals(model, sixMinW + 0.5 * (sixMinW - cp), 20, cp - under, 10, seconds);
    });
    expect(Math.abs(mean(left))).toBeLessThan(20); // −95 with the time constant used before
    expect(mean(left.map(Math.abs))).toBeLessThan(30);
  });
});

describe("efforts of more than an hour", () => {
  const model = fitCriticalPower({ best5min: 313, best20min: 266 });
  const hour = 3600;

  it("changes nothing up to an hour", () => {
    expect(longEffortCap(model, hour)).toBe(Number.POSITIVE_INFINITY);
    expect(maxPowerFor(model, 0, hour)).toBe(model.cp);
    expect(maxPowerFor(model, model.wPrime, 1200)).toBeCloseTo(266, 6);
  });

  it("falls under critical power past it, without a step at the hour", () => {
    expect(maxPowerFor(model, model.wPrime, hour + 1)).toBeCloseTo(maxPowerFor(model, model.wPrime, hour), 1);
    const watts = [1.5, 2, 3, 4].map((h) => maxPowerFor(model, model.wPrime, h * hour));
    expect(watts).toEqual([...watts].sort((a, b) => b - a));
    expect(watts[1]).toBeLessThan(0.95 * model.cp);
    expect(watts[3]).toBeGreaterThan(0.8 * model.cp);
  });

  it("reads the same both ways", () => {
    for (const h of [1.5, 2, 4]) expect(longEffortSeconds(model, longEffortCap(model, h * hour))).toBeCloseTo(h * hour, 3);
    expect(longEffortSeconds(model, sustainablePower(model, hour))).toBe(Number.POSITIVE_INFINITY);
  });

  it("gives a power just over critical the same time, asked how long or asked for hours", () => {
    const power = model.cp + 1;
    const { maxSeconds } = assessAttack({ model, balanceJ: model.wPrime, targetPower: power, remainingS: 3 * hour });
    expect(maxSeconds).toBeLessThan(1.5 * hour);
    // The reserve alone would last more than four hours at 1 W over.
    expect(decideHold(model, model.wPrime, power, true).holdS).toBe(Math.round(maxSeconds));
    // Under an hour, only the reserve decides.
    expect(decideHold(model, model.wPrime, model.cp + 20, true).holdS).toBe(Math.round(model.wPrime / 20));
  });

  it("no longer says yes to critical power for three hours", () => {
    const at = (targetPower: number, remainingS: number) => assessAttack({ model, balanceJ: model.wPrime, targetPower, remainingS });
    const three = at(model.cp, 3 * hour);
    expect(three.holdsToFinish).toBe(false);
    expect(three.maxSeconds).toBeGreaterThan(hour);
    expect(three.maxSeconds).toBeLessThan(2 * hour);
    expect(at(three.maxPowerToFinish - 1, 3 * hour).holdsToFinish).toBe(true);
    expect(at(model.cp, hour).holdsToFinish).toBe(true);
    expect(decideHorizon(model, model.wPrime, model.cp, 3 * hour, false).verdict).not.toBe("go");
  });

  it("gives the same power on a known road as for the time it takes", () => {
    for (const hours of [0.5, 1.2, 2, 4]) {
      // A flat road: the time falls about as the cube root of the power.
      const clock = (p: number) => hours * hour * (model.cp / p) ** (1 / 3);
      for (const balanceJ of [0, model.wPrime / 2, model.wPrime]) {
        const p = maxPowerOnCourse(model, balanceJ, clock);
        expect(p).toBeCloseTo(maxPowerFor(model, balanceJ, clock(p)), 1);
      }
    }
  });
});
