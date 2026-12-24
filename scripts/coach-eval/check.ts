/**
 * Scores a spoken answer against the rules of the prompt and what its situation expects (see scenarios.ts).
 */
import { faithful, inventedNumbers } from "../../src/coach/guard";
import { buildMessage } from "../../src/coach/prompt";
import type { CoachRequest } from "../../src/coach/request";

/** What the prompt forbids in the wording: the answer is read aloud to someone who knows none of the app's jargon. */
const STYLE: [name: string, pattern: RegExp][] = [
  ["jargon", /\bverdict\b|\bpartial\b|\bC\.?P\b|\bW[ -]?prime\b|\bW['’′]/i],
  ["bare zone number", /\bzone \d(?!\s*,?\s*\(?(?:recovery|endurance|tempo|threshold|vo2|pma|seuil|anaerobic|anaérobie|sprint|neuromuscular))/i],
  ["symbol or abbreviation", /%|\d\s?(?:W|km|m|min|s|sec|bpm|kJ|km\/h|W\/kg)(?![\p{L}\d])/u],
  ["markdown or emoji", /[*#`_]|^\s*[-•]\s|\p{Extended_Pictographic}/mu],
];

/** A warning in the answer: the word itself, or a heart rate called too high. */
const WARNING = /\bcautions?\b|heart rate[^.!?]*\b(?:high|elevated)\b|(?:cardiaque|cardio|cœur)[^.!?]*\b(?:haut|élevée?)(?!\p{L})/iu;

export interface AnswerCheck {
  words: number;
  numbers: number[];
  /** Numbers that appear nowhere in the facts sent (after allowing rounded durations). */
  invented: number[];
  tooLong: boolean;
  tooManyNumbers: boolean;
  /** True when the app would give this text to the rider; otherwise it falls back to the computed answer. */
  used: boolean;
  /** Warns the rider although the facts hold no warning about the heart rate. */
  falseAlarm: boolean;
  /** Wording rules broken, by name. */
  style: string[];
}

/**
 * Checks a spoken answer against the rules of the prompt: at most 35 words, at most two numbers, no number that the
 * facts do not contain (2 % rounding allowed), no warning they do not hold, no jargon, symbol or markup. Numbers written in words cannot be
 * checked this way.
 */
export function checkAnswer(text: string, request: CoachRequest): AnswerCheck {
  const words = text.split(/\s+/).filter(Boolean).length;
  const numbers = [...text.matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => Number(m[0].replace(",", ".")));
  return {
    words,
    numbers,
    invented: inventedNumbers(text, request),
    tooLong: words > 35,
    tooManyNumbers: numbers.length > 2,
    used: text.trim() !== "" && faithful(text, request),
    falseAlarm: WARNING.test(text) && !/^CAUTION|^Note: heart rate/m.test(buildMessage(request)),
    style: STYLE.filter(([, pattern]) => pattern.test(text)).map(([name]) => name),
  };
}
