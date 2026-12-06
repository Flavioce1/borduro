import { describe, expect, it } from "vitest";
import { profileFromCurve } from "../src/profile";
import { fitCriticalPower } from "../src/engine/criticalPower";

const zwift = [
  { windowS: 300, watts: 264 },
  { windowS: 1200, watts: 212 },
];

describe("profileFromCurve", () => {
  it("keeps the best of Zwift and external personal bests", () => {
    const p = profileFromCurve(zwift, { safety: 1, extra: { best5min: 306, best20min: 238 } });
    expect(p).toEqual({ best5min: 306, best20min: 238 });
  });

  it("applies the safety factor", () => {
    const p = profileFromCurve(zwift, { safety: 0.95 });
    expect(p.best5min).toBeCloseTo(250.8, 6);
    expect(p.best20min).toBeCloseTo(201.4, 6);
  });

  it("gives CP 215.33 W and W′ 27200 J from 306/238 with no margin (worked out by hand)", () => {
    const m = fitCriticalPower(profileFromCurve([], { safety: 1, extra: { best5min: 306, best20min: 238 } }));
    expect(m.wPrime).toBeCloseTo(27200, 6);
    expect(m.cp).toBeCloseTo(215.3333, 3);
  });

  it("rejects a missing 5-min or 20-min effort and an invalid factor", () => {
    expect(() => profileFromCurve([])).toThrow();
    expect(() => profileFromCurve(zwift, { safety: 1.2 })).toThrow();
  });
});
