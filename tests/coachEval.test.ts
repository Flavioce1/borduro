import { describe, expect, it } from "vitest";
import { checkAnswer, SCENARIOS } from "../scripts/coach-eval/scenarios";
import { prepareAnswer } from "../src/coach/answer";
import { buildMessage } from "../src/coach/prompt";
import { validateCoachRequest } from "../src/coach/request";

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
  });

  it("gives the model the context that matters", () => {
    for (const pattern of wanted.context ?? []) expect(message).toMatch(pattern);
    if (wanted.caution !== undefined) expect(message.includes("CAUTION:")).toBe(wanted.caution);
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
});
