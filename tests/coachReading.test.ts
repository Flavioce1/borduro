import { describe, expect, it } from "vitest";
import { heardByRider, kappa, loadFinalists, loadSample, scriptGrade, type Reading } from "../scripts/coach-eval/reading";

describe("agreement of two graders", () => {
  it("is 1 when they always agree and 0 when they agree as often as chance would", () => {
    expect(kappa(["a", "b", "a"], ["a", "b", "a"])).toBe(1);
    expect(kappa(["a", "a"], ["a", "a"])).toBe(1);
    expect(kappa(["a", "a", "b", "b"], ["a", "b", "a", "b"])).toBe(0);
    // Textbook case: 35 of 50 the same, half of it by chance.
    const pairs = [...Array<string>(20).fill("yy"), ...Array<string>(5).fill("yn"), ...Array<string>(10).fill("ny"), ...Array<string>(15).fill("nn")];
    expect(kappa(pairs.map((p) => p[0]), pairs.map((p) => p[1]))).toBeCloseTo(0.4);
  });
});

describe("what the rider hears", () => {
  const read = (model: string, scenario: string, grade: Reading["grade"]): Reading => ({ model, scenario, run: 1, grade, reason: "" });

  it("is the computed answer when the app blocks the one of the model", () => {
    const readings = [read("computed", "a", "beside"), read("computed", "b", "good"), read("m", "a", "false"), read("m", "b", "false")];
    const heard = heardByRider(readings, (r) => r.scenario === "a");
    expect(heard.get("m")!.map((r) => r.grade)).toEqual(["beside", "false"]);
    expect(heard.get("computed")!.map((r) => r.grade)).toEqual(["beside", "good"]);
  });
});

describe("published readings", () => {
  it("are all about an answer that is saved", () => {
    for (const reading of [...loadFinalists(), ...loadSample()]) expect(() => scriptGrade(reading)).not.toThrow();
  });
});
