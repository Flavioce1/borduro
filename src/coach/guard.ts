import { figuresIn, plainText, type Figure } from "./figures";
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

/** A question the rules do not recognize comes in the rider's own words, whose figures nobody computed. */
const OWN_WORDS = /^Question \(the rider's own words\): .*$/m;

/**
 * A reserve below zero. Figures are read without their sign, and "after bridging: -35%" must not let an answer promise
 * that 35 percent will be left.
 */
const BELOW_ZERO = /(?<=(?:reserve:?|after bridging:) )-\d+%/gi;
const SAYS_BELOW_ZERO = /(?<![\p{L}\p{N}])[-−](?:\s?\p{N}|\p{L})|(?<!\p{L})(?:minus|moins|negative|négati(?:f|ve)|(?:below|under|past|beyond|sous) z[eé]ro|short|debt|dette|deficit|déficit|manqu\p{L}*)(?!\p{L})/iu;

/** Figures of the facts, kept while the answer to this request streams in; a reserve below zero is set apart. */
const factsOf = new WeakMap<CoachRequest, { facts: Figure[]; belowZero: Figure[] }>();

function factFigures(request: CoachRequest, text: string): Figure[] {
  let read = factsOf.get(request);
  if (!read) {
    const message = buildMessage(request).replace(OWN_WORDS, "").replace(EXPLANATIONS, "");
    read = { facts: figuresIn(message.replace(BELOW_ZERO, "")), belowZero: figuresIn((message.match(BELOW_ZERO) ?? []).join(", ")) };
    factsOf.set(request, read);
  }
  return SAYS_BELOW_ZERO.test(plainText(text)) ? [...read.facts, ...read.belowZero] : read.facts;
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

const YES = /^(?:yes|yeah|yep|yup|sure|of course|certainly|absolutely|definitely|do it|let's go|go for it|oui|ouais|bien sûr|carrément|absolument|certainement|vas-y|allez-y|fonce)(?!\p{L}| not| pas)/iu;
/** "Attack now", "go, 450 watts", "tu peux y aller": a yes without the word. Not "go easy", nor "attacking is too hard". */
const PUSH = /^(?:(?:go|attack|bridge|push|attaque|lance-toi)(?=\s*(?:[,.!:;]|$|(?:now|hard|ahead|at|maintenant|à)(?!\p{L})))|you can (?:go|attack|bridge|do it|push)(?!\p{L})|tu peux (?:y aller|attaquer|foncer|le faire)(?!\p{L}))/iu;
const NO = /^(?:(?:no|nope)(?!\p{L}| (?:problem|worries|stress|doubt))|non(?!\p{L})|(?:absolutely|certainly|definitely|of course) not(?!\p{L})|(?:absolument|certainement|bien sûr) pas(?!\p{L}))/iu;

/**
 * How the answer starts, where the decision is, without quotes nor a first "okay". Both languages are read: a small
 * model sometimes answers in the wrong one.
 */
const opening = (text: string) => plainText(text).replace(/’/g, "'").replace(/^[«"“\s]+/u, "").replace(/^(?:ok(?:ay)?|alright|well|alors|bon|allez)[\s,.!:]+/iu, "");

/**
 * "Your heart rate now is 207" names what it measures without its unit: without this, any fact could give the 207, a
 * power included. A figure with a unit of its own ("your heart rate is fine, hold 320 watts") is left alone.
 */
const HEART_RATE = /((?:heart rate|(?:fréquence|rythme) cardiaque|cardio|cœur|coeur|pouls)(?:[’']s|\s+(?:now|right now|currently|still|is|was|at|around|about|est|bat|monte|à|de|autour|environ|toujours|maintenant|actuellement))*\s+\d{2,3})(?=\s*(?:[.,;:!?](?!\d)|$|\s(?:right|now|and|but|which|at the|et|mais|là|maintenant|en ce moment)(?!\p{L})))/giu;
const withHeartRateUnit = (text: string) => plainText(text).replace(HEART_RATE, "$1 bpm");

/**
 * Figures of the answer that the facts do not contain, as said. A figure with a unit must come from a fact in the
 * same unit: a reserve at 45 % does not allow "hold 45 watts". The figures of a free question may only be repeated to
 * say no: "is 600 watts easy?" does not make 600 watts a power to hold.
 */
export function inventedNumbers(text: string, request: CoachRequest): number[] {
  const facts = factFigures(request, text);
  const known = request.kind === "free" && NO.test(opening(text)) ? [...facts, ...figuresIn(request.facts.question)] : facts;
  return figuresIn(withHeartRateUnit(text))
    .filter((f) => !isWording(f) && !known.some((fact) => (f.unit === undefined ? sameNumber(f, fact) : f.unit === fact.unit && sameQuantity(f, fact))))
    .map((f) => f.said);
}

/** Digits of another script: the voice may say them, and nothing here can check them. */
const UNREADABLE = /(?![0-9])\p{N}/u;

/** The decision comes first in an answer: a "yes" on a computed no, or the reverse, is a misread verdict. */
function contradictsVerdict(text: string, request: CoachRequest): boolean {
  if (request.kind !== "attack" && request.kind !== "hold" && request.kind !== "bridge") return false;
  const { verdict } = request.facts;
  const start = opening(text);
  if (verdict === "no" || verdict === "stay") return YES.test(start) || PUSH.test(start);
  // On a warning sign the coach may well start with a no, whatever the reserve allows.
  if (verdict === "go" || verdict === "bridge") return NO.test(start) && !/^CAUTION/m.test(buildMessage(request));
  return false;
}

/** True when the model's text can be given to the rider. */
export function faithful(text: string, request: CoachRequest): boolean {
  return !UNREADABLE.test(plainText(text)) && inventedNumbers(text, request).length === 0 && !contradictsVerdict(text, request);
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
