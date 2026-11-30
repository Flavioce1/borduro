import { describe, expect, it } from "vitest";
import { profileFromCurve } from "../src/profile";
import { fitCriticalPower } from "../src/engine/criticalPower";

const zwift = [
  { windowS: 300, watts: 264 },
  { windowS: 1200, watts: 212 },
];

describe("profileFromCurve", () => {
  it("garde le meilleur entre Zwift et les records externes", () => {
    const p = profileFromCurve(zwift, { safety: 1, extra: { best5min: 306, best20min: 238 } });
    expect(p).toEqual({ best5min: 306, best20min: 238 });
  });

  it("applique le coefficient de securite", () => {
    const p = profileFromCurve(zwift, { safety: 0.95 });
    expect(p.best5min).toBeCloseTo(250.8, 6);
    expect(p.best20min).toBeCloseTo(201.4, 6);
  });

  it("donne CP 215.33 W et W' 27200 J avec 306/238 sans marge (calcul a la main)", () => {
    const m = fitCriticalPower(profileFromCurve([], { safety: 1, extra: { best5min: 306, best20min: 238 } }));
    expect(m.wPrime).toBeCloseTo(27200, 6);
    expect(m.cp).toBeCloseTo(215.3333, 3);
  });

  it("refuse sans effort de 5 ou 20 min et un coefficient invalide", () => {
    expect(() => profileFromCurve([])).toThrow();
    expect(() => profileFromCurve(zwift, { safety: 1.2 })).toThrow();
  });
});
