import { describe, expect, it } from "vitest";
import { prepareAnswer } from "../src/coach/answer";
import { faithful, faithfulSoFar } from "../src/coach/guard";
import type { CoachRequest } from "../src/coach/request";
import { SCENARIOS } from "../scripts/coach-eval/scenarios";

function requestFor(question: string, name = "race: attack with a fresh reserve near the line"): CoachRequest {
  const context = SCENARIOS.find((s) => s.name === name)?.context;
  if (!context) throw new Error("Unknown scenario");
  const answer = prepareAnswer(question, context);
  if (answer.kind !== "ready") throw new Error(answer.text);
  return answer.request;
}

describe("faithful", () => {
  const go = requestFor("can I go at 320 W to the line?");
  const no = requestFor("can I go at 900 W?");

  it("accepts figures of the facts, rounded durations included", () => {
    expect(faithful("Yes, 320 watts holds to the line, about 3 minutes.", go)).toBe(true);
    expect(faithful("No, 900 watts is far too much.", no)).toBe(true);
  });

  it("refuses a figure that the facts do not contain", () => {
    expect(faithful("Hold 412 watts.", go)).toBe(false);
    expect(faithful("Drink 750 milliliters now.", go)).toBe(false);
    expect(faithful("You have 1,200 metres to go.", go)).toBe(false);
  });

  it("refuses a decision opposite to the computed one", () => {
    expect(faithful("Yes, go now!", no)).toBe(false);
    expect(faithful("No, stay where you are.", go)).toBe(false);
    expect(faithful("Oui, vas-y.", { ...no, language: "fr" } as CoachRequest)).toBe(false);
    expect(faithful("Non, reste au chaud.", { ...go, language: "fr" } as CoachRequest)).toBe(false);
  });

  it("does not take other openings for a decision", () => {
    expect(faithful("No problem, that holds to the line.", go)).toBe(true);
    expect(faithful("Nobody will follow you at 320 watts.", go)).toBe(true);
  });

  it("lets the coach say no on a warning sign", () => {
    const caution = requestFor("how hard can I keep going?", "ride: heart rate too high for an easy effort");
    expect(faithful("No, ease off and drink.", caution)).toBe(true);
  });

  it("accepts the text the code computes for every scenario", () => {
    for (const s of SCENARIOS) {
      const answer = prepareAnswer(s.question, s.context);
      if (answer.kind !== "ready") throw new Error(answer.text);
      expect(faithful(answer.quickText, answer.request), `${s.name}: ${answer.quickText}`).toBe(true);
    }
  });

  it("checks a streaming answer on its complete sentences only", () => {
    expect(faithfulSoFar("Yes. Hold 3", go)).toBe("Yes.");
    expect(faithfulSoFar("Hold 4", go)).toBe("");
    expect(faithfulSoFar("Hold 412 watts. Then", go)).toBeUndefined();
  });
});
