import { describe, expect, it } from "vitest";
import { gradesChart, speedChart } from "../scripts/coach-eval/charts";
import { checkAnswer, GRADES, inOtherLanguage, requestOf } from "../scripts/coach-eval/check";
import { computedAnswers, difference, goodBySituation, gradeShares, interval, mostRepeated, scoreAnswers } from "../scripts/coach-eval/compare";
import { SCENARIOS } from "../scripts/coach-eval/scenarios";

const scenario = SCENARIOS.find((s) => s.name === "ride: how hard can I keep going")!;
const { request } = requestOf(scenario);
const GOOD = "You're good, you can go up to 271 watts for about twenty minutes.";

describe("grade of an answer", () => {
  it.each([
    ["good", GOOD],
    ["clumsy", "You're good, up to 271 W for about twenty minutes."],
    ["beside", "You're good, keep the legs turning."],
    ["wrong", "Caution, your heart rate is too high, stay under 271 watts."],
    ["blocked", "You're good, up to 340 watts."],
    ["blocked", ""],
  ])("is %s for %j", (grade, text) => {
    expect(checkAnswer(text, request, scenario).grade).toBe(grade);
  });

  it("is wrong when the answer says what the situation makes false", () => {
    expect(checkAnswer(GOOD, request, { wrong: /up to/ }).grade).toBe("wrong");
  });

  it("is beside the point in the other language", () => {
    const text = "Oui, tu peux tenir jusqu'à 271 watts pendant vingt minutes.";
    expect(checkAnswer(text, request, scenario)).toMatchObject({ otherLanguage: true, grade: "beside" });
  });
});

describe("language of an answer", () => {
  it.each([
    ["Non, c'est trop dur, lève le pied.", "fr"],
    ["Oui, tu tiens 300 watts pendant sept minutes.", "fr"],
    ["T’as les jambes pour ça, vas-y.", "fr"],
    ["No, it's too hard, ease off.", "en"],
    ["Go for it, you can hold that to the line.", "en"],
  ] as const)("%j is in %s", (text, language) => {
    expect(inOtherLanguage(text, language)).toBe(false);
    expect(inOtherLanguage(text, language === "fr" ? "en" : "fr")).toBe(true);
  });

  it("does not judge an answer without a common word", () => {
    expect(inOtherLanguage("271 watts.", "fr")).toBe(false);
  });
});

describe("comparison of two models", () => {
  const answers = (text: (name: string, run: number) => string) =>
    scoreAnswers(SCENARIOS.flatMap(({ name }) => [1, 2].map((run) => ({ scenario: name, run, text: text(name, run) }))));
  const silent = answers(() => "");
  const once = answers((name, run) => (name === scenario.name && run === 1 ? GOOD : ""));

  it("shares out every answer between the grades", () => {
    const shares = gradeShares(once);
    expect(GRADES.reduce((sum, grade) => sum + shares[grade], 0)).toBeCloseTo(1);
    expect(shares.good).toBeCloseTo(1 / once.length);
    expect(goodBySituation(once).get(scenario.name)).toBe(0.5);
  });

  it("leaves out an answer to a situation that is gone", () => {
    expect(scoreAnswers([{ scenario: "no longer there", run: 1, text: GOOD }])).toEqual([]);
  });

  it("gives the same interval for the same answers, wider when the situations disagree", () => {
    const mixed = Array.from({ length: 40 }, (_, i) => i % 2);
    const [low, high] = interval(mixed);
    expect(interval(mixed)).toEqual([low, high]);
    expect(low).toBeGreaterThan(0.3);
    expect(low).toBeLessThan(0.4);
    expect(high).toBeGreaterThan(0.6);
    expect(high).toBeLessThan(0.7);
    expect(interval([1, 1, 1])).toEqual([1, 1]);
    expect(interval([])).toEqual([0, 0]);
  });

  it("shows a model that says the same words whatever the question", () => {
    const parrot = answers((name, run) => (run === 2 ? `${name.length} watts. Reste dans les roues.` : ""));
    expect(mostRepeated(parrot)).toEqual({ phrase: "watts reste dans", situations: SCENARIOS.length, share: 1 });
    // Said twice in one situation is said once.
    expect(mostRepeated(answers((name) => (name === scenario.name ? GOOD : "")))).toMatchObject({ situations: 1 });
    expect(mostRepeated(silent)).toEqual({ phrase: "", situations: 0, share: 0 });
  });

  it("scores the computed answers, which the app never blocks and which are never false", () => {
    const shares = gradeShares(computedAnswers());
    expect(computedAnswers()).toHaveLength(SCENARIOS.length);
    expect(shares).toMatchObject({ wrong: 0, blocked: 0 });
    expect(shares.good).toBeGreaterThan(0.2);
  });

  it("finds no difference between a model and itself", () => {
    expect(difference(once, once)).toEqual({ mean: 0, low: 0, high: 0 });
    expect(difference(once, silent).mean).toBeCloseTo(0.5 / SCENARIOS.length);
  });
});

describe("charts", () => {
  it.each(["light", "dark"] as const)("draws every model in the %s theme", (theme) => {
    const shares = { good: 0.6, clumsy: 0.1, beside: 0.1, wrong: 0.05, blocked: 0.15 };
    const grades = gradesChart([{ label: "A <1>", shares }, { label: "B", shares }], theme);
    const speed = speedChart([{ label: "A <1>", good: 0.6, firstS: 1.2 }, { label: "B", good: 0.61, firstS: 1.2 }], theme);
    for (const image of [grades, speed]) {
      expect(image).toMatch(/^<svg [^]*<\/svg>\n$/);
      expect(image).toContain(">A &lt;1></text>");
      expect(image).not.toMatch(/NaN|undefined/);
    }
  });
});
