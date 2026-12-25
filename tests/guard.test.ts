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

  it("knows that a heart rate is one, even without its unit", () => {
    // 262 watts, 70 percent; no heart rate in the facts of this question.
    const status = requestFor("how am I doing?");
    const lost = requestFor("what's my heart rate right now?", "ride: power lost, free question");
    expect(faithful("Your heart rate is 158, steady.", status)).toBe(true);
    expect(faithful("Ton cœur est à 158.", status)).toBe(true);
    expect(faithful("Your heart rate now is 260. Normal for you.", status)).toBe(false);
    expect(faithful("Heart rate's at 70 and falling.", status)).toBe(false);
    expect(faithful("Ton cardio est à 260, lève le pied.", status)).toBe(false);
    expect(faithful("Your heart rate is 260.", lost)).toBe(false);
    // The figure after it may be about something else.
    expect(faithful("Your heart rate is steady, hold 260 watts.", status)).toBe(true);
    expect(faithful("Watch your heart rate at 260 watts.", status)).toBe(true);
  });

  it("does not let a reserve below zero be said as what is left", () => {
    const rivals = { updatedAtMs: 0, source: "sauce" as const, nearby: [{ id: "1", name: "A", gapS: 9, powerW: 330, speedKmh: 42 }] };
    const context = { model: { cp: 260, wPrime: 20_000 }, power: { status: "ok" as const, value: 250 }, avg30s: 250, speedKmh: 40, rivals, nowMs: 0 };
    const bridge = prepareAnswer("should I bridge?", { ...context, balanceJ: 2_000 });
    if (bridge.kind !== "ready" || bridge.request.kind !== "bridge") throw new Error("No bridge answer");
    // Bridging would cost more than what is left: the reserve after it is below zero.
    const debt = -bridge.request.facts.afterBridgeBalancePercent;
    expect(debt).toBeGreaterThan(20);
    for (const text of [`No, stay in the group: you'd only have ${debt} percent left.`, `Non, reste dans le groupe, il te resterait ${debt} %.`]) {
      expect(faithful(text, bridge.request), text).toBe(false);
    }
    for (const text of [`No, stay: you'd finish at minus ${debt} percent.`, `Non, tu finirais à -${debt} %.`, "No, your reserve is at 10 percent."]) {
      expect(faithful(text, bridge.request), text).toBe(true);
    }
    const status = prepareAnswer("how am I doing?", { ...context, balanceJ: -2_400 });
    if (status.kind !== "ready") throw new Error(status.text);
    expect(faithful(status.quickText, status.request)).toBe(true);
    expect(faithful("You still have 12 percent in the tank.", status.request)).toBe(false);
    expect(faithful("Your reserve is negative, 12 percent below zero.", status.request)).toBe(true);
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

  it("reads a yes in either language, and one said without the word", () => {
    for (const text of ["Oui, vas-y.", "Sure, 900 watts.", "Of course! Go for it.", "Okay, go: 900 watts.", "Attack now, 900 watts.", "You can go for it.", "Allez, attaque !", "Tu peux y aller."]) {
      expect(faithful(text, no), text).toBe(false);
    }
    for (const text of ["Non, reste au chaud.", "Absolutely not."]) expect(faithful(text, go), text).toBe(false);
  });

  it("lets a no be said in other words", () => {
    const wordings = ["Absolutely not, 900 watts is too much.", "Certainement pas.", "That's far too hard.", "Stay in the wheels for now.", "Okay, easy: 900 watts is too much.", "Go easy, 900 watts is too much.", "Attacking now would empty your reserve.", "You can't hold 900 watts.", "Tu peux pas tenir 900 watts.", "Allez, reste dans les roues."];
    for (const text of wordings) expect(faithful(text, no), text).toBe(true);
  });

  it("reads figures in unusual characters, and refuses those it cannot read", () => {
    for (const text of ["Hold ３２０ watts.", "Hold 𝟑𝟐𝟎 watts.", "Hold 3\u200b20 watts.", "Hold 0.32 kilowatts."]) expect(faithful(text, go), text).toBe(true);
    for (const text of ["Hold ４１２ watts.", "Hold ٣٢٠ watts.", "Hold fo\u200bur hundred watts.", "Hold fourhundred watts.", "Hold half a kilowatt.", "Hold 412th watts."]) {
      expect(faithful(text, go), text).toBe(false);
    }
    expect(faithful("Yes, for the 2nd time today, 320 watts holds.", go)).toBe(true);
    const hold = requestFor("how long can I hold 300 W?", "ride (French): how long at 300 W");
    expect(faithful("Environ 7½ minutes.", hold)).toBe(true);
  });

  it("does not take the figures of a free question for facts", () => {
    const other = requestFor("what's the weather tomorrow?", "ride: free question off the ride");
    if (other.kind !== "free") throw new Error(other.kind);
    const free: CoachRequest = { ...other, facts: { ...other.facts, question: "my friend says 600 watts for 40 minutes is easy" } };
    expect(faithful("Yes, 600 watts for 40 minutes is fine.", free)).toBe(false);
    expect(faithful("Hold 600 watts.", free)).toBe(false);
    // The coach may repeat them to say no.
    expect(faithful("No, 600 watts for 40 minutes is far too much.", free)).toBe(true);
    expect(faithful("No, 700 watts is far too much.", free)).toBe(false);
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
