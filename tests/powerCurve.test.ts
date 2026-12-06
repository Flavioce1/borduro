import { describe, expect, it } from "vitest";
import { bestAverage, mergeCurves, powerCurve, toPerSecondPower } from "../src/engine/powerCurve";
import { recordsToSamples } from "../src/history/fit";

describe("toPerSecondPower", () => {
  it("puts each sample on its second and fills gaps with 0 W", () => {
    const out = toPerSecondPower([
      { t: 0, power: 100 },
      { t: 1, power: 200 },
      { t: 4, power: 300 },
    ]);
    expect(out).toEqual([100, 200, 0, 0, 300]);
  });

  it("returns an empty array with no samples", () => {
    expect(toPerSecondPower([])).toEqual([]);
  });
});

describe("bestAverage", () => {
  it("finds the best rolling window (worked out by hand)", () => {
    // 3 s windows: (1+2+3)/3=2, (2+3+10)/3=5, (3+10+10)/3=7.667, (10+10+1)/3=7
    expect(bestAverage([1, 2, 3, 10, 10, 1], 3)).toBeCloseTo(23 / 3, 10);
  });

  it("returns undefined if the activity is shorter than the window", () => {
    expect(bestAverage([100, 100], 5)).toBeUndefined();
  });

  it("rejects an invalid window", () => {
    expect(() => bestAverage([1, 2, 3], 0)).toThrow();
    expect(() => bestAverage([1, 2, 3], 1.5)).toThrow();
  });

  it("a pause in the middle lowers the average instead of inflating it", () => {
    const withGap = toPerSecondPower([
      { t: 0, power: 300 },
      { t: 1, power: 300 },
      { t: 4, power: 300 },
      { t: 5, power: 300 },
    ]);
    expect(bestAverage(withGap, 6)).toBe(200);
  });
});

describe("powerCurve and mergeCurves", () => {
  it("computes 5 s, 1 min and 5 min on a steady effort", () => {
    const ride = new Array(400).fill(250);
    const curve = powerCurve(ride);
    expect(curve.map((p) => p.windowS)).toEqual([5, 60, 300]);
    expect(curve.every((p) => p.watts === 250)).toBe(true);
  });

  it("keeps the best value for each duration across rides", () => {
    const merged = mergeCurves([
      [{ windowS: 5, watts: 500 }, { windowS: 60, watts: 300 }],
      [{ windowS: 5, watts: 450 }, { windowS: 60, watts: 320 }, { windowS: 300, watts: 250 }],
    ]);
    expect(merged).toEqual([
      { windowS: 5, watts: 500 },
      { windowS: 60, watts: 320 },
      { windowS: 300, watts: 250 },
    ]);
  });
});

describe("recordsToSamples", () => {
  it("converts time and speed from m/s to km/h, and skips records without power", () => {
    const samples = recordsToSamples([
      { timestamp: "2026-11-16T10:00:00Z", power: 100, speed: 10, heart_rate: 120 },
      { timestamp: "2026-11-16T10:00:01Z" },
      { timestamp: "2026-11-16T10:00:02Z", power: 200, cadence: 90, distance: 50 },
    ]);
    expect(samples).toEqual([
      { t: 0, power: 100, hr: 120, speedKmh: 36 },
      { t: 2, power: 200, cadence: 90, distanceM: 50 },
    ]);
  });

  it("reads the altitude, preferring the enhanced field", () => {
    const samples = recordsToSamples([
      { timestamp: "2026-11-16T10:00:00Z", power: 100, altitude: 12.4 },
      { timestamp: "2026-11-16T10:00:01Z", power: 100, altitude: 12.4, enhanced_altitude: 12.6 },
      { timestamp: "2026-11-16T10:00:02Z", power: 100 },
    ]);
    expect(samples.map((s) => s.altitudeM)).toEqual([12.4, 12.6, undefined]);
  });
});
