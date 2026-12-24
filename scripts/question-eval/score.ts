/**
 * Scores the question parser (src/coach/questions.ts) on a set of labelled questions.
 *
 * Three outcomes, because two of them are not worth the same: a question sent to the language model by mistake still
 * gets an answer from the ride's facts, while a question taken for another one gets the right answer to the wrong
 * question.
 */
import { parseQuestion, type Intent, type ParsedQuestion } from "../../src/coach/questions";

export interface LabelledQuestion {
  id: string;
  lang: "fr" | "en";
  /** The question as a speech recognizer writes it. */
  text: string;
  /** The words pronounced, when the recognizer wrote others or wrote a number in digits. */
  said?: string;
  expect: ParsedQuestion;
  /** Other intents a sensible coach could also choose, for the few ambiguous questions. */
  alsoOk?: Intent[];
  tags: string[];
}

export type Outcome =
  /** The intent and every number that changes the answer. */
  | "right"
  /** Sent to the language model as a free question, although a rule should have answered. */
  | "free"
  /** Another intent, or a wrong or missing number. */
  | "wrong";

const near = (a: number | undefined, b: number | undefined, tolerance: number) =>
  a === undefined || b === undefined ? a === b : Math.abs(a - b) <= tolerance;

/** Compares only what the answer depends on: a zone named in an attack question changes nothing (see src/coach/answer.ts). */
export function outcome(got: ParsedQuestion, question: Pick<LabelledQuestion, "expect" | "alsoOk">): Outcome {
  const { expect, alsoOk = [] } = question;
  if (got.intent !== expect.intent && !alsoOk.includes(got.intent)) return got.intent === "unknown" ? "free" : "wrong";
  // A free question carries no number: the model reads the rider's own words.
  if (got.intent === "unknown") return near(got.remainingKm, expect.remainingKm, 0.05) ? "right" : "wrong";
  const effort = got.intent === "attack" || got.intent === "hold";
  if (!near(got.remainingKm, expect.remainingKm, 0.05)) return "wrong";
  if (effort) {
    if (!near(got.targetPower, expect.targetPower, 0) || !near(got.durationS, expect.durationS, 1)) return "wrong";
    if (!near(got.deltaPower, expect.deltaPower, 0)) return "wrong";
  }
  if (got.intent === "zone" && got.zone !== expect.zone) return "wrong";
  const asksPower = got.intent === "hold" && expect.intent === "hold" && expect.durationS === undefined && expect.targetPower === undefined;
  if (asksPower && Boolean(got.horizon) !== Boolean(expect.horizon)) return "wrong";
  return "right";
}

export interface Tally {
  n: number;
  right: number;
  free: number;
  wrong: number;
}

export function tally(outcomes: readonly Outcome[]): Tally {
  const count = (o: Outcome) => outcomes.filter((x) => x === o).length;
  return { n: outcomes.length, right: count("right"), free: count("free"), wrong: count("wrong") };
}

export const scoreText = (questions: readonly LabelledQuestion[]) =>
  questions.map((question) => ({ question, got: parseQuestion(question.text, { unseen: true }) })).map((r) => ({ ...r, outcome: outcome(r.got, r.question) }));
