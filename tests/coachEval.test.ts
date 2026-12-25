import { describe, expect, it } from "vitest";
import { checkAnswer } from "../scripts/coach-eval/check";
import { SCENARIOS } from "../scripts/coach-eval/scenarios";
import { prepareAnswer } from "../src/coach/answer";
import { inventedNumbers } from "../src/coach/guard";
import { buildMessage, buildPrompt } from "../src/coach/prompt";
import { wordFacts } from "../src/coach/factWording";
import { validateCoachRequest } from "../src/coach/request";
import { COACH_ANSWERS } from "./fixtures/coachAnswers";

/**
 * Offline evaluation, deterministic part: for each synthetic scenario, the code must decide the right thing,
 * put the right context in front of the model, and say nothing in its instant answer that the facts lack.
 */
describe.each(SCENARIOS)("scenario: $name", ({ question, context, expect: wanted }) => {
  const prepared = prepareAnswer(question, { ...context, nowMs: Date.now() });
  if (prepared.kind !== "ready") throw new Error(`refused: ${prepared.text}`);
  const { request, quickText } = prepared;
  const message = buildMessage(request);

  it("decides in code", () => {
    expect(request.kind).toBe(wanted.kind);
    if (wanted.verdict) expect((request.facts as { verdict?: string }).verdict).toBe(wanted.verdict);
    if (wanted.level) expect((request.facts as { level?: string }).level).toBe(wanted.level);
  });

  it("gives the model the context that matters", () => {
    for (const pattern of wanted.context ?? []) expect(message).toMatch(pattern);
    if (wanted.caution !== undefined) expect(message.includes("CAUTION:")).toBe(wanted.caution);
  });

  it("tells the model about warnings only when there is one", () => {
    const prompt = buildPrompt(request);
    // Every fact reaches the model, in words; the decision may be followed by the main point.
    for (const line of wordFacts(message, request.language).split("\n")) expect(prompt.user).toContain(line);
    // What the model copies from the worded facts must pass the check of its answer.
    expect(inventedNumbers(prompt.user.replace(/since minutes 5 to 10/, ""), request)).toEqual([]);
    expect(prompt.system.includes("CAUTION")).toBe(message.includes("CAUTION:"));
    expect(prompt.system).toContain("A lost signal is unknown");
  });

  it("survives the server's validation unchanged", () => {
    expect(validateCoachRequest(JSON.parse(JSON.stringify(request)))).toEqual(request);
  });

  it("keeps the instant answer to the facts", () => {
    const check = checkAnswer(quickText, request);
    expect(check.invented).toEqual([]);
    expect(check.tooLong).toBe(false);
  });

  it("keeps the message short", () => {
    expect(message.length).toBeLessThan(1400);
  });
});

/**
 * The patterns that score a model's answers, proved on written ones: a pattern that misreads an answer would distort a
 * comparison of models without anyone seeing it.
 */
describe("expected answers", () => {
  const scored = SCENARIOS.filter((s) => s.answer || s.wrong);

  it("are all proved on written answers", () => {
    expect(Object.keys(COACH_ANSWERS).sort()).toEqual(scored.map((s) => s.name).sort());
  });

  describe.each(scored)("$name", ({ name, question, context, answer, wrong }) => {
    const { good, bad } = COACH_ANSWERS[name] ?? { good: [], bad: [] };
    const prepared = prepareAnswer(question, { ...context, nowMs: Date.now() });
    if (prepared.kind !== "ready") throw new Error(`refused: ${prepared.text}`);
    // Models write either apostrophe.
    const spellings = (text: string) => [text, text.replaceAll("'", "\u2019")];

    it("accepts good answers", () => {
      expect(good.length).toBeGreaterThan(0);
      for (const text of good.flatMap(spellings)) {
        if (answer) expect(text).toMatch(answer);
        if (wrong) expect(text).not.toMatch(wrong);
      }
    });

    it("has good answers that the app would give to the rider", () => {
      for (const text of good) {
        expect([text, checkAnswer(text, prepared.request)]).toMatchObject([text, { used: true, tooLong: false, tooManyNumbers: false, falseAlarm: false, style: [] }]);
      }
    });

    it("refuses bad answers", () => {
      expect(bad.length).toBeGreaterThan(0);
      for (const text of bad.flatMap(spellings)) {
        expect([text, (answer?.test(text) ?? true) && !wrong?.test(text)]).toEqual([text, false]);
      }
    });

    it("never calls the instant answer wrong", () => {
      if (wrong) expect(prepared.quickText).not.toMatch(wrong);
    });
  });
});

describe("the main point", () => {
  const promptFor = (name: string) => {
    const s = SCENARIOS.find((x) => x.name === name)!;
    const r = prepareAnswer(s.question, { ...s.context, nowMs: Date.now() });
    if (r.kind !== "ready") throw new Error(r.text);
    return buildPrompt(r.request).user;
  };

  it.each([
    ["race: attack after a heavy week", "Decision: yes, but only for about 2 minutes, and you are very tired after heavy training"],
    ["race: attack before a climbing finish (time on the road)", "about 2 minutes, and there is a climb before the finish"],
    ["ride: heart rate too high for an easy effort", "too hard now, and your heart rate is too high, ease off now"],
    ["ride: power lost, free question", "Main point: the power signal is lost"],
    ["ride: what's ahead", "Main point: a climb of about 6 minutes starts in 6.5 kilometers"],
    ["race: shape of the riders around", "Main point: 1 of the 4 riders around shows signs of fatigue"],
  ])("is chosen by the code for %j", (name, line) => {
    expect(promptFor(name)).toContain(line);
  });

  it("is left out when nothing changes the advice", () => {
    expect(promptFor("race: attack with a fresh reserve near the line")).toContain("Decision: yes, it is sustainable\n");
    // The heart rate is only a note there: never a warning.
    expect(promptFor("race: heart rate at the highest seen in the finale (a note, not a stop)")).toContain("Decision: yes, for a long time\n");
  });

  it("leaves an ordinary heart rate out of a decision, never one that holds a warning", () => {
    expect(promptFor("race: attack with a fresh reserve near the line")).not.toMatch(/heart rate/i);
    expect(promptFor("race: shape of the riders around")).not.toMatch(/heart rate/i);
    expect(promptFor("race: heart rate at the highest seen in the finale (a note, not a stop)")).toContain("Heart rate: 187 beats");
    expect(promptFor("ride: thin profile")).toContain("Heart rate: 138 beats");
  });

  it("gives the decision in words, without the app's jargon", () => {
    for (const s of SCENARIOS) expect(promptFor(s.name)).not.toMatch(/verdict|\bpartial\b/i);
  });
});

describe("answer checker", () => {
  const prepared = prepareAnswer("how hard can I keep going?", SCENARIOS[3]!.context);
  if (prepared.kind !== "ready") throw new Error();

  it("accepts numbers from the facts, rounded durations included", () => {
    expect(checkAnswer("Yes, keep it under 271 watts for about 20 minutes.", prepared.request)).toMatchObject({ invented: [], tooManyNumbers: false });
  });

  it("flags an invented number, too many numbers and a long answer", () => {
    const c = checkAnswer(`Hold 312 watts, 20 minutes, 185 now. ${"word ".repeat(40)}`, prepared.request);
    expect(c.invented).toEqual([312]);
    expect(c.tooManyNumbers).toBe(true);
    expect(c.tooLong).toBe(true);
  });

  it("says whether the app would give the answer to the rider", () => {
    expect(checkAnswer("Yes, keep it under 271 watts.", prepared.request).used).toBe(true);
    expect(checkAnswer("Yes, hold 312 watts.", prepared.request).used).toBe(false);
    expect(checkAnswer("", prepared.request).used).toBe(false);
  });

  it("flags a warning that the facts do not hold, not one that they do", () => {
    const answer = "Caution, your heart rate is too high, ease off.";
    expect(checkAnswer(answer, prepared.request).falseAlarm).toBe(true);
    for (const calm of ["Your heart rate is steady, keep it up.", "Your heart rate isn't too high, keep going.", "Caution, your reserve is almost empty."]) {
      expect([calm, checkAnswer(calm, prepared.request).falseAlarm]).toEqual([calm, false]);
    }
    expect(checkAnswer("Attention, ton cœur bat trop vite.", prepared.request).falseAlarm).toBe(true);
    expect(checkAnswer("Ton rythme cardiaque est trop élevé.", prepared.request).falseAlarm).toBe(true);
    const warned = SCENARIOS.find((s) => s.name === "ride: heart rate too high for an easy effort")!;
    const high = prepareAnswer(warned.question, warned.context);
    if (high.kind !== "ready") throw new Error();
    expect(checkAnswer(answer, high.request).falseAlarm).toBe(false);
  });

  it.each([
    ["Hold 271 watts for 20 minutes.", 2],
    ["Hold two hundred seventy-one watts for twenty minutes, your heart rate is at a hundred and fifty beats.", 3],
    ["You have three minutes twenty left.", 1],
    ["Go up to 274 watts, your twenty-minute best, and stay at 274 watts for 20 minutes.", 2],
    ["Tiens deux cent soixante et onze watts pendant vingt minutes.", 2],
    ["You're the only one left, one more push.", 0],
  ])("counts the numbers heard in %j", (text, count) => {
    expect(checkAnswer(text, prepared.request).numbers).toHaveLength(count);
  });

  it.each([
    ["Your W' is low.", ["jargon"]],
    ["You're in zone 3, ease off.", ["bare zone number"]],
    ["You're in zone 3 tempo, ease off.", []],
    ["Hold 271 W.", ["symbol or abbreviation"]],
    ["You have 70% left.", ["symbol or abbreviation"]],
    ["**Go** now.", ["markdown or emoji"]],
    ["Tomorrow's ride is another story.", []],
    ["Hold 271 watts, about twenty minutes to go.", []],
    ["Continuez à 271 watts, votre réserve est pleine.", ["formal vous"]],
    ["Reste chez toi, tu as assez roulé, le nez dans le vent.", []],
  ])("checks the wording of %j", (text, style) => {
    expect(checkAnswer(text, prepared.request).style).toEqual(style);
  });
});
