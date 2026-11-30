import { describe, expect, it } from "vitest";
import { bestAverage, mergeCurves, powerCurve, toPerSecondPower } from "../src/engine/powerCurve";
import { recordsToSamples } from "../src/history/fit";

describe("toPerSecondPower", () => {
  it("place chaque mesure sur sa seconde et met 0 W dans les trous", () => {
    const out = toPerSecondPower([
      { t: 0, power: 100 },
      { t: 1, power: 200 },
      { t: 4, power: 300 },
    ]);
    expect(out).toEqual([100, 200, 0, 0, 300]);
  });

  it("renvoie un tableau vide sans mesure", () => {
    expect(toPerSecondPower([])).toEqual([]);
  });
});

describe("bestAverage", () => {
  it("trouve la meilleure fenetre glissante (calcul a la main)", () => {
    // fenetres de 3 s : (1+2+3)/3=2, (2+3+10)/3=5, (3+10+10)/3=7.667, (10+10+1)/3=7
    expect(bestAverage([1, 2, 3, 10, 10, 1], 3)).toBeCloseTo(23 / 3, 10);
  });

  it("renvoie undefined si l'activite est plus courte que la fenetre", () => {
    expect(bestAverage([100, 100], 5)).toBeUndefined();
  });

  it("refuse une fenetre invalide", () => {
    expect(() => bestAverage([1, 2, 3], 0)).toThrow();
    expect(() => bestAverage([1, 2, 3], 1.5)).toThrow();
  });

  it("une pause au milieu baisse la moyenne au lieu de la gonfler", () => {
    const withGap = toPerSecondPower([
      { t: 0, power: 300 },
      { t: 1, power: 300 },
      { t: 4, power: 300 },
      { t: 5, power: 300 },
    ]);
    expect(bestAverage(withGap, 6)).toBe(200);
  });
});

describe("powerCurve et mergeCurves", () => {
  it("calcule 5 s, 1 min, 5 min sur un effort constant", () => {
    const ride = new Array(400).fill(250);
    const curve = powerCurve(ride);
    expect(curve.map((p) => p.windowS)).toEqual([5, 60, 300]);
    expect(curve.every((p) => p.watts === 250)).toBe(true);
  });

  it("garde le meilleur de chaque duree entre plusieurs sorties", () => {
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
  it("convertit temps, vitesse m/s en km/h et ignore les mesures sans puissance", () => {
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
});
