import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { outcome, scoreText, tally, type LabelledQuestion } from "../scripts/question-eval/score";

const load = (name: string) => JSON.parse(readFileSync(new URL(`../scripts/question-eval/${name}.json`, import.meta.url), "utf8")) as LabelledQuestion[];

describe("questions of a rider out of breath", () => {
  it("reads the questions the rules were written with", () => {
    const results = scoreText(load("dev"));
    const missed = results.filter((r) => r.outcome !== "right").map((r) => `${r.outcome}: ${r.question.text}`);
    expect(missed.length, missed.join("\n")).toBeLessThanOrEqual(5);
  });

  it("answers in time for a race, whatever the length of the text", () => {
    const start = performance.now();
    scoreText([{ id: "long", lang: "en", text: "how long can he hold ".repeat(400), said: "", expect: { intent: "rival" }, tags: [] }]);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe("the score", () => {
  const attack = { expect: { intent: "attack" as const, targetPower: 300 } };

  it("tells a question sent to the model from a question taken for another", () => {
    expect(outcome({ intent: "attack", targetPower: 300 }, attack)).toBe("right");
    expect(outcome({ intent: "unknown" }, attack)).toBe("free");
    expect(outcome({ intent: "hold", targetPower: 300 }, attack)).toBe("wrong");
    expect(outcome({ intent: "attack", targetPower: 320 }, attack)).toBe("wrong");
  });

  it("accepts the other sensible readings of an ambiguous question", () => {
    expect(outcome({ intent: "status" }, { expect: { intent: "zone" }, alsoOk: ["status"] })).toBe("right");
  });

  it("counts each outcome", () => {
    expect(tally(["right", "right", "free", "wrong"])).toEqual({ n: 4, right: 2, free: 1, wrong: 1 });
  });
});
