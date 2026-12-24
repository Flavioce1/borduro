import { figuresIn, type Figure } from "./figures";
import type { Language } from "./language";
import { buildMessage } from "./prompt";
import type { CoachRequest } from "./request";
import { completeSentences } from "./speechChunks";

/**
 * Checks what the model wrote before the rider sees or hears it. The code computes and the model phrases: a sentence
 * with a figure the facts do not contain, or that says the opposite of the computed decision, is not the coach's
 * answer, and the text computed by the code is used instead.
 * Figures are read in digits and in words, with their unit (see figures.ts). A right figure given to the wrong thing in
 * the same unit (the best 5 minutes for the power to hold) cannot be caught this way.
 */

/**
 * Explanations of the facts for the model, whose figures are nobody's: "(go = 20 minutes or more…)" must not let an
 * answer promise 20 minutes.
 */
const EXPLANATIONS = /\((?:go|bridge|stronger) = [^)]*\)|\(heart rate > [^)]*\)|since minutes 5 to 10/g;

/** Figures of the facts, kept while the answer to this request streams in. */
const factsOf = new WeakMap<CoachRequest, Figure[]>();

function factFigures(request: CoachRequest): Figure[] {
  let facts = factsOf.get(request);
  if (!facts) {
    facts = figuresIn(buildMessage(request).replace(EXPLANATIONS, ""));
    factsOf.set(request, facts);
  }
  return facts;
}

/** The most a rounded figure may be off, whatever the rounding: "2 minutes" is not a way to say 1 min 5 s. */
const MAX_ROUNDING = 0.25;

/** Rounding people do when they speak: a duration to the minute, long ones to 5 minutes, seconds to 5 s. */
function durationStep(f: Figure): number {
  if (f.value >= 1200 && f.value % 300 === 0) return Math.max(300, f.step);
  if (f.step === 1 && f.value >= 10 && f.value % 5 === 0) return 5;
  return f.step;
}

function sameQuantity(said: Figure, fact: Figure): boolean {
  const off = Math.abs(said.value - fact.value);
  if (off <= 0.02 * fact.value + 1e-9) return true;
  if (said.unit === "zone" || off > MAX_ROUNDING * fact.value) return false;
  // Durations round up or down ("7 minutes" for 7 min 40 s), the rest to the nearest digit said.
  return said.unit === "s" ? off < durationStep(said) : off <= said.step / 2 + 1e-9;
}

/** A figure said without a unit ("hold 320", "about 7"): any fact may give it, durations as whole minutes. */
function sameNumber(said: Figure, fact: Figure): boolean {
  const near = (value: number) => Math.abs(said.said - value) <= Math.max(0.5, 0.02 * value);
  if (fact.unit !== "s") return near(fact.said);
  return near(fact.said) || Math.abs(said.said * 60 - fact.value) < 60;
}

/** A small number in words without a unit is rarely a measure: "one more push", "the two of you". */
const isWording = (f: Figure) => f.words && f.unit === undefined && f.value < 20;

/**
 * Figures of the answer that the facts do not contain, as said. A figure with a unit must come from a fact in the
 * same unit: a reserve at 45 % does not allow "hold 45 watts".
 */
export function inventedNumbers(text: string, request: CoachRequest): number[] {
  const facts = factFigures(request);
  return figuresIn(text)
    .filter((f) => !isWording(f) && !facts.some((fact) => (f.unit === undefined ? sameNumber(f, fact) : f.unit === fact.unit && sameQuantity(f, fact))))
    .map((f) => f.said);
}

const YES: Record<Language, RegExp> = {
  en: /^(?:yes|yeah|yep|absolutely|definitely|go for it)(?!\p{L})/iu,
  fr: /^(?:oui|ouais|vas-y|fonce|carrément)(?!\p{L})/iu,
};
const NO: Record<Language, RegExp> = {
  en: /^(?:no|nope)(?!\p{L}| (?:problem|worries|stress|doubt))/iu,
  fr: /^non(?!\p{L})/iu,
};

/** The decision comes first in an answer: a "yes" on a computed no, or the reverse, is a misread verdict. */
function contradictsVerdict(text: string, request: CoachRequest, language: Language): boolean {
  if (request.kind !== "attack" && request.kind !== "hold" && request.kind !== "bridge") return false;
  const { verdict } = request.facts;
  const start = text.trim().replace(/^[«"“\s]+/u, "");
  if (verdict === "no" || verdict === "stay") return YES[language].test(start);
  // On a warning sign the coach may well start with a no, whatever the reserve allows.
  if (verdict === "go" || verdict === "bridge") return NO[language].test(start) && !/^CAUTION/m.test(buildMessage(request));
  return false;
}

/** True when the model's text can be given to the rider. */
export function faithful(text: string, request: CoachRequest, language: Language = request.language ?? "en"): boolean {
  return inventedNumbers(text, request).length === 0 && !contradictsVerdict(text, request, language);
}

/**
 * For an answer still streaming in: its complete sentences, checked. `undefined` once one of them is wrong; an empty
 * text means there is nothing to show yet.
 */
export function faithfulSoFar(streamed: string, request: CoachRequest): string | undefined {
  // The last sentence may still be growing ("at 3" before "at 320 watts"). The others are given as written: the voice
  // reads the final text from where this one stops.
  const { complete } = completeSentences(streamed);
  return faithful(complete, request) ? complete : undefined;
}
