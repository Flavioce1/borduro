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

  it("reads figures written in words", () => {
    expect(faithful("Yes, three hundred and twenty watts for about three minutes.", go)).toBe(true);
    expect(faithful("Hold three hundred and ninety watts.", go)).toBe(false);
    expect(faithful("Hold three ninety to the line.", go)).toBe(false);
    expect(faithful("Tiens trois cent vingt watts.", go)).toBe(true);
    expect(faithful("Tiens trois cent quatre-vingt-dix watts.", go)).toBe(false);
  });

  it("refuses a figure of the facts given in another unit", () => {
    // The reserve is at 70 %, the best 5 minutes at 330 W; the heart rate, 158, is only a fact of the status question.
    expect(faithful("Your reserve is at 70 percent.", go)).toBe(true);
    expect(faithful("Hold 70 watts.", go)).toBe(false);
    expect(faithful("Hold 158 watts.", go)).toBe(false);
    expect(faithful("Hold 158 watts.", requestFor("how am I doing?"))).toBe(false);
    expect(faithful("Your heart is at 158 beats per minute.", requestFor("how am I doing?"))).toBe(true);
    expect(faithful("Take 30 grams of sugar.", go)).toBe(false);
    expect(faithful("Drop back to zone two.", go)).toBe(false);
  });

  it("accepts the rounding of speech, not more", () => {
    // The answer holds for 7 min 5 s.
    const hold = requestFor("how long can I hold 300 W?", "ride (French): how long at 300 W");
    for (const text of ["About seven minutes.", "Environ sept minutes.", "7 min 5 s.", "Eight minutes at the very most."]) {
      expect(faithful(text, hold), text).toBe(true);
    }
    for (const text of ["About nine minutes.", "Une dizaine de minutes.", "Seven and a half hours."]) {
      expect(faithful(text, hold), text).toBe(false);
    }
  });

  it("does not take the explanations given to the model for facts", () => {
    // 175 bpm and 108 % are what the code calls a tired rider, not anyone's figures.
    const peloton = requestFor("what shape are the riders around me in?", "race: shape of the riders around");
    expect(faithful("The strongest is at 103 percent.", peloton)).toBe(true);
    expect(faithful("Their hearts are at 175 beats per minute.", peloton)).toBe(false);
    // "go = 20 minutes or more": without the rider's bests, nothing says 20 minutes.
    const { rider: _rider, live: _live, ...bare } = requestFor("how long can I hold 300 W?", "ride (French): how long at 300 W");
    expect(faithful("Seven minutes.", bare as CoachRequest)).toBe(true);
    expect(faithful("Twenty minutes, easy.", bare as CoachRequest)).toBe(false);
  });

  it("lets everyday wording through", () => {
    for (const text of ["One more push, then the two of you share the work.", "Give it a second.", "Pas un watt de plus.", "Un dernier effort."]) {
      expect(faithful(text, go), text).toBe(true);
    }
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
