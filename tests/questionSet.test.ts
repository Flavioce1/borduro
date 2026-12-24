import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { outcome, scoreText, tally, type LabelledQuestion } from "../scripts/question-eval/score";

const load = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as LabelledQuestion[];
const shares = (questions: LabelledQuestion[]) => {
  const { n, right, wrong } = tally(scoreText(questions).map((r) => r.outcome));
  return { right: right / n, wrong: wrong / n };
};

describe("questions of a rider out of breath", () => {
  it("reads the questions the rules were written with", () => {
    const { right, wrong } = shares(load("../src/coach/questionExamples.json"));
    expect(right).toBeGreaterThan(0.97);
    expect(wrong).toBeLessThan(0.01);
  });

  it("reads questions it was not written with", () => {
    const { right, wrong } = shares(load("../scripts/question-eval/heldout.json"));
    expect(right).toBeGreaterThan(@@R@@);
    expect(wrong).toBeLessThan(@@W@@);
  });

  it("does not hang on a very long text", () => {
    const start = performance.now();
    scoreText([{ id: "long", lang: "en", text: "how long can he hold ".repeat(400), expect: { intent: "rival" }, tags: [] }]);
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
