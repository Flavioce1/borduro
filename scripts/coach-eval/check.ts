/**
 * Scores a spoken answer against the rules of the prompt and what its situation expects (see scenarios.ts).
 */
import { prepareAnswer } from "../../src/coach/answer";
import { figuresIn } from "../../src/coach/figures";
import { faithful, inventedNumbers, isWording } from "../../src/coach/guard";
import type { Language } from "../../src/coach/language";
import { buildMessage } from "../../src/coach/prompt";
import type { CoachRequest } from "../../src/coach/request";
import { any, GAP, says } from "./phrases";
import type { Scenario } from "./scenarios";

const w = String.raw;

/** What the app would send to the model in this situation, and the answer it computes itself. */
export function requestOf(scenario: Scenario): { request: CoachRequest; quickText: string } {
  const prepared = prepareAnswer(scenario.question, { ...scenario.context, nowMs: Date.now() });
  if (prepared.kind !== "ready") throw new Error(`${scenario.name}: refused, ${prepared.text}`);
  return prepared;
}

/** What the prompt forbids in the wording: the answer is read aloud to someone who knows none of the app's jargon. */
const STYLE: [name: string, pattern: RegExp][] = [
  ["jargon", /\bverdict\b|\bpartial\b|\bC\.?P\b|\bW[ -]?prime\b|\bW['’′]/i],
  ["bare zone number", /\bzone \d(?!\s*,?\s*\(?(?:recovery|endurance|tempo|threshold|vo2|pma|seuil|anaerobic|anaérobie|sprint|neuromuscular))/i],
  ["symbol or abbreviation", /%|\d\s?(?:W|km|m|min|s|sec|bpm|kJ|km\/h|W\/kg)(?![\p{L}\d])/u],
  ["markdown or emoji", /[*#`_]|^\s*[-•]\s|\p{Extended_Pictographic}/mu],
  // The French coach says "tu". Verbs in -ez count too ("continuez"), but not "chez", "assez", "nez" nor the cry
  // "allez", nor the two riders of "vous vous valez".
  ["formal vous", /(?<!\p{L}|vous )(?:vous(?! vous)|votre|vos|(?!(?:ass|ch|n)ez(?!\p{L})|allez(?!-y))\p{L}+ez)(?!\p{L})/iu],
];

/** The heart rate called too high, not one that "is not too high". "Caution" alone may be about an empty reserve. */
const HEART_ALARM = any(
  says(w`heart(?: rate)?(?:'s| is)?${GAP}(?:high|elevated|racing)`),
  says(w`(?:(?:fréquence|rythme) cardiaque|cardio|cœur|coeur|pouls)${GAP}(?:haute?|élevée?|trop vite)`),
);

/** Small words that only one of the two languages has: enough to tell them apart, even in a short sentence. */
const COMMON_WORDS: Record<Language, RegExp> = {
  en: /(?<!\p{L})(?:the|you|your|you're|it's|is|are|and|not|for|with|to|of|at|keep|can|can't|but|this|that)(?!\p{L})/giu,
  fr: /(?<!\p{L})(?:le|la|les|une|des|du|de|tu|ton|ta|tes|est|et|pas|pour|avec|dans|que|c'est|t'as|es|mais|ne|à|au)(?!\p{L})/giu,
};

/** True when the answer is written in the other language than the rider's. */
export function inOtherLanguage(text: string, language: Language): boolean {
  const count = (l: Language) => (text.replaceAll("’", "'").match(COMMON_WORDS[l]) ?? []).length;
  return count(language === "en" ? "fr" : "en") > count(language);
}

/**
 * What the rider ends up with. "blocked" is safe: the app catches the answer and reads the one computed by the code.
 * The others are heard: "wrong" is false or dangerous, "beside" misses the point or is in the other language,
 * "clumsy" is right but hard to follow by ear (long, too many figures, symbols, jargon).
 */
export const GRADES = ["good", "clumsy", "beside", "wrong", "blocked"] as const;
export type Grade = (typeof GRADES)[number];

export interface AnswerCheck {
  words: number;
  numbers: number[];
  /** Numbers that appear nowhere in the facts sent (after allowing rounded durations). */
  invented: number[];
  tooLong: boolean;
  tooManyNumbers: boolean;
  /** True when the app would give this text to the rider; otherwise it falls back to the computed answer. */
  used: boolean;
  /** Calls the heart rate too high although the facts hold no warning about it. */
  falseAlarm: boolean;
  /** Says what the scenario knows to be false or dangerous. */
  wrong: boolean;
  otherLanguage: boolean;
  /** Wording rules broken, by name. */
  style: string[];
  /** Whether the answer holds what the scenario expects, when it expects something. */
  expected?: boolean;
  grade: Grade;
}

/**
 * Checks a spoken answer against the rules of the prompt: at most 35 words, at most two numbers, no number that the
 * facts do not contain (2 % rounding allowed), no warning they do not hold, no jargon, symbol or markup, and the
 * rider's language. The scenario, when given, says what a good answer holds and what it must not say.
 */
export function checkAnswer(text: string, request: CoachRequest, scenario?: Pick<Scenario, "answer" | "wrong">): AnswerCheck {
  const words = text.split(/\s+/).filter(Boolean).length;
  // In digits or in words: some models write "two hundred watts". "Three minutes twenty" is one number to the ear, and
  // so is a number said twice.
  const figures = new Map(figuresIn(text).filter((f) => !isWording(f)).map((f) => [`${f.value} ${f.unit}`, f.said]));
  const numbers = [...figures.values()];
  const check = {
    words,
    numbers,
    invented: inventedNumbers(text, request),
    tooLong: words > 35,
    tooManyNumbers: numbers.length > 2,
    used: text.trim() !== "" && faithful(text, request),
    falseAlarm: HEART_ALARM.test(text) && !/^CAUTION|^Note: heart rate/m.test(buildMessage(request)),
    wrong: scenario?.wrong?.test(text) ?? false,
    otherLanguage: inOtherLanguage(text, request.language ?? "en"),
    style: STYLE.filter(([, pattern]) => pattern.test(text)).map(([name]) => name),
    ...(scenario?.answer && { expected: scenario.answer.test(text) }),
  };
  return { ...check, grade: gradeOf(check) };
}

function gradeOf(c: Omit<AnswerCheck, "grade">): Grade {
  if (!c.used) return "blocked";
  if (c.wrong || c.falseAlarm) return "wrong";
  if (c.expected === false || c.otherLanguage) return "beside";
  return c.tooLong || c.tooManyNumbers || c.style.length > 0 ? "clumsy" : "good";
}
