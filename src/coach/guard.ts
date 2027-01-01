import { figuresIn, plainText, type Figure } from "./figures";
import { buildMessage } from "./prompt";
import type { CoachRequest } from "./request";
import { completeSentences, splitSentences } from "./speechChunks";

/**
 * Checks what the model wrote before the rider sees or hears it. The code computes and the model phrases: a sentence
 * with a figure the facts do not contain, or that says the opposite of the computed decision, is not the coach's
 * answer, and the text computed by the code is used instead.
 * Figures are read in digits and in words, with their unit (see figures.ts). A right figure given to the wrong thing in
 * the same unit (the power of the group for the power to hold) cannot be caught this way.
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
 * that 35 percent will be left, nor "moins de 35 %".
 */
const BELOW_ZERO = /(?<=(?:reserve:?|after bridging:) )-\d+%/gi;
export const SAYS_BELOW_ZERO = /(?<![\p{L}\p{N}])[-−](?:\s?\p{N}|\p{L})|(?<!\p{L})(?:minus|(?<!au )moins(?! de )|negative|négati(?:f|ve)|(?:below|under|past|beyond|sous) z[eé]ro|(?<!in )short|debt|dette|deficit|déficit|manqu\p{L}*)(?!\p{L})/iu;

/**
 * The rider's best efforts: context, not advice. "480 watts will hold to the line" must not pass because 480 watts is
 * their best minute, so these powers and durations need a sentence that says where they come from, or that they are not
 * the answer ("three minutes, not five minutes").
 */
const BESTS = /; best efforts .*?(?=\.(?:\s|$))|^Comparison: .*$/gm;
const SAYS_BEST = /(?<!\p{L})(?:bests?|records?|pr|pb|personal|ever|you(?:'ve| have)? (?:already )?(?:did|done|held|hit)|meilleure?s?|(?:tu as|t'as) (?:déjà )?(?:fait|tenu)|(?:your|ta|ton) (?:\S+[- ](?:minute|second)|(?:puissance|effort|moyenne) (?:sur|de) (?:\S+ ?(?:minute|seconde)|\d+ ?s))s?|(?:not|pas) \S+ (?:minute|second|seconde|watt)s?)(?!\p{L})/iu;

interface FactFigures {
  facts: Figure[];
  belowZero: Figure[];
  bests: Figure[];
}

/** Models write either apostrophe. */
export const straight = (text: string) => plainText(text).replace(/’/g, "'");

/** Figures of the facts, kept while the answer to this request streams in. */
const factsOf = new WeakMap<CoachRequest, FactFigures>();

/** Figures that a sentence of the answer may use: some need to be named for what they are. */
function factFigures(request: CoachRequest, sentence: string): Figure[] {
  let read = factsOf.get(request);
  if (!read) {
    const message = buildMessage(request).replace(OWN_WORDS, "").replace(EXPLANATIONS, "");
    const only = (part: RegExp) => figuresIn((message.match(part) ?? []).join(", "));
    read = { facts: figuresIn(message.replace(BELOW_ZERO, "").replace(BESTS, "")), belowZero: only(BELOW_ZERO), bests: only(BESTS) };
    factsOf.set(request, read);
  }
  const said = straight(sentence);
  return [...read.facts, ...(SAYS_BELOW_ZERO.test(said) ? read.belowZero : []), ...(SAYS_BEST.test(said) ? read.bests : [])];
}

/** The most a rounded figure may be off, whatever the rounding: "2 minutes" is not a way to say 1 min 5 s. */
export const MAX_ROUNDING = 0.25;

/** Rounding people do when they speak: a duration to the minute, long ones to 5 minutes, seconds to 5 s. */
export function durationStep(f: Figure): number {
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
export const isWording = (f: Figure) => f.words && f.unit === undefined && f.value < 20;

const YES = /^(?:yes|yeah|yep|yup|sure|of course|certainly|absolutely|definitely|do it|let's go|go for it|oui|ouais|bien sûr|carrément|absolument|certainement|vas-y|allez-y|fonce)(?!\p{L}| not| pas)/iu;
/** "Attack now", "go, 450 watts", "tu peux y aller": a yes without the word. Not "go easy", nor "attacking is too hard". */
const PUSH = /^(?:(?:go|attack|bridge|jump|push|attaque|saute|lance-toi)(?=\s*(?:[,.!:;]|$|(?:now|hard|ahead|across|at|maintenant|à)(?!\p{L})))|you can (?:go|attack|bridge|jump|do it|push)(?!\p{L})|tu peux (?:y aller|attaquer|sauter|foncer|le faire)(?!\p{L}))/iu;
const NO = /^(?:(?:no|nope)(?!\p{L}| (?:problem|worries|stress|doubt))|non(?!\p{L})|(?:absolutely|certainly|definitely|of course) not(?!\p{L})|(?:absolument|certainement|bien sûr) pas(?!\p{L})|not (?:now|yet|right now)(?!\p{L})|pas (?:maintenant|encore|tout de suite)(?!\p{L}))/iu;

/**
 * How the answer starts, where the decision is, without quotes nor a first "okay". Both languages are read: a small
 * model sometimes answers in the wrong one.
 */
const opening = (text: string) => straight(text).replace(/^[«"“\s]+/u, "").replace(/^(?:ok(?:ay)?|alright|well|alors|bon|allez)[\s,.!:]+/iu, "");

/**
 * "Your heart rate now is 207" names what it measures without its unit: without this, any fact could give the 207, a
 * power included. A figure with a unit of its own ("your heart rate is fine, hold 320 watts") is left alone.
 */
const HEART_RATE = /((?:heart rate|(?:fréquence|rythme) cardiaque|cardio|cœur|coeur|pouls)(?:[’']s|\s+(?:now|right now|currently|still|is|was|at|around|about|est|bat|monte|à|de|autour|environ|toujours|maintenant|actuellement))*\s+\d{2,3})(?=\s*(?:[.,;:!?](?!\d)|$|\s(?:right|now|and|but|which|at the|et|mais|là|maintenant|en ce moment)(?!\p{L})))/giu;
export const withHeartRateUnit = (text: string) => plainText(text).replace(HEART_RATE, "$1 bpm");

/**
 * Figures of the answer that the facts do not contain, as said. A figure with a unit must come from a fact in the
 * same unit: a reserve at 45 % does not allow "hold 45 watts". The figures of a free question may only be repeated to
 * say no: "is 600 watts easy?" does not make 600 watts a power to hold.
 */
export function inventedNumbers(text: string, request: CoachRequest): number[] {
  const own = request.kind === "free" && NO.test(opening(text)) ? figuresIn(request.facts.question) : [];
  return text.split("\n").flatMap(splitSentences).flatMap((sentence) => {
    const known = [...factFigures(request, sentence), ...own];
    return figuresIn(withHeartRateUnit(sentence))
      .filter((f) => !isWording(f) && !known.some((fact) => (f.unit === undefined ? sameNumber(f, fact) : f.unit === fact.unit && sameQuantity(f, fact))))
      .map((f) => f.said);
  });
}

/** Digits of another script: the voice may say them, and nothing here can check them. */
export const UNREADABLE = /(?![0-9])\p{N}/u;

/** What makes a yes a short one: "yes, but…", "only", "not to the line". Not "until the finish", nor "under your best". */
const LIMIT = /(?<!\p{L})(?:only|but|just for|at most|max(?:imum)?|no (?:more|longer)|not (?:for long|all the way|to the)|won't (?:last|hold)|can't hold|short|brief(?:ly)?|(?:until|up to)(?! the (?:finish|line|end))|(?:under|below)(?! your (?:best|record|limit))|(?<!(?:under|below|within) your )limit(?:ed)?|careful(?:ly)?|then (?:ease|back|recover|sit|settle)|ease (?:off|back|up)|back off|mais|seulement|juste (?:pour|pendant)|au (?:plus|maximum)|pas (?:plus|longtemps|jusqu)|court(?:e|es|s)?|bref|jusqu'(?:à|au)(?! (?:l'|la |le )?(?:arrivée|ligne|fin|bout))|(?:sous|en dessous)(?! (?:de )?t(?:on|a|es) (?:record|meilleur|limite))|(?<!(?:sous|dessous de) ta )limite|attention|puis|ensuite|relâche|lève le pied)(?!\p{L})/iu;
/** A yes for later. "Bridge now and recover in the group" is not one. */
const LATER = /(?<!\p{L})(?:wait(?:ing)?|not (?:yet|now|right now)|later|hold off|first|(?<!at )once|recover(?:ed)?(?! (?:in|on|there|after))|attends?|attendre|patiente|pas (?:encore|maintenant|tout de suite)|plus tard|d'abord|récup(?:ère|éré|érer)(?! (?:dans|après|là)))(?!\p{L})/iu;
const NOW = /(?<!\p{L}|(?:not|not right|for|pas) )(?:(?:right )?now|at once|right away|immediately|maintenant|tout de suite)(?!\p{L})/iu;

/** The limit computed for a yes of a limited time, or to a lower power. */
function limitOf(request: CoachRequest): Figure | undefined {
  const { value, unit } =
    request.kind === "attack" ? { value: request.facts.attackSeconds, unit: "s" as const }
    : request.kind !== "hold" ? { value: undefined, unit: undefined }
    : request.facts.maxPowerW !== undefined ? { value: request.facts.maxPowerW, unit: "W" as const }
    : { value: request.facts.holdS, unit: "s" as const };
  return value === undefined ? undefined : { value, unit, step: 1, said: value, words: false };
}

/** "You can hold 900 watts": a yes, unless it names another power, the one that does hold. */
const HOLDS = /^(?:you can (?:hold(?! (?:on|back|off)(?!\p{L}))|sustain|keep)|tu peux (?:tenir|garder)|tu (?:tiens|tiendras))(?!\p{L}| pas)/iu;
function saysItHolds(start: string, request: CoachRequest): boolean {
  if ((request.kind !== "attack" && request.kind !== "hold") || !HOLDS.test(start)) return false;
  const value = request.kind === "attack" ? request.facts.targetPower : request.facts.powerW;
  const said = figuresIn(start).find((f) => f.unit === "W");
  return !said || sameQuantity(said, { value, unit: "W", step: 1, said: value, words: false });
}

/** A yes that leaves out what the decision holds it to: "Yes, go for it" when it is "yes, but only for about 2 minutes". */
function saysYesTooFreely(text: string, request: CoachRequest): boolean {
  if (request.kind !== "attack" && request.kind !== "hold" && request.kind !== "bridge") return false;
  const { verdict } = request.facts;
  const start = opening(text);
  const yes = YES.test(start) || PUSH.test(start);
  if (verdict === "wait") return yes && (!LATER.test(start) || NOW.test(start));
  if (verdict === "no") return saysItHolds(start, request) && !LIMIT.test(start);
  if (verdict !== "partial" || !(yes || saysItHolds(start, request))) return false;
  const limit = limitOf(request);
  return !LIMIT.test(start) && !(limit && figuresIn(text).some((f) => f.unit === limit.unit && sameQuantity(f, limit)));
}

/** The decision comes first in an answer: a "yes" on a computed no, or the reverse, is a misread verdict. */
function contradictsVerdict(text: string, request: CoachRequest): boolean {
  if (request.kind !== "attack" && request.kind !== "hold" && request.kind !== "bridge" && request.kind !== "zone") return false;
  const { verdict } = request.facts;
  const start = opening(text);
  // "Am I in zone 2?": one zone off is a no. "Push hard" may then be the right advice.
  if (request.kind === "zone" && (verdict === "partial" || verdict === "no")) return YES.test(start);
  if (verdict === "no" || verdict === "stay") return YES.test(start) || PUSH.test(start);
  // On a warning sign the coach may well start with a no, whatever the reserve allows.
  if (verdict === "go" || verdict === "bridge") return NO.test(start) && !/^CAUTION/m.test(buildMessage(request));
  return false;
}

/** Nothing said so far is wrong. */
const holdsUp = (text: string, request: CoachRequest) => !UNREADABLE.test(plainText(text)) && inventedNumbers(text, request).length === 0 && !contradictsVerdict(text, request);

/** True when the model's text can be given to the rider. */
export function faithful(text: string, request: CoachRequest): boolean {
  return holdsUp(text, request) && !saysYesTooFreely(text, request);
}

/**
 * For an answer still streaming in: its complete sentences, checked. `undefined` once one of them is wrong; an empty
 * text means there is nothing to show yet: a yes waits for the sentence that says its limit.
 */
export function faithfulSoFar(streamed: string, request: CoachRequest): string | undefined {
  // The last sentence may still be growing ("at 3" before "at 320 watts"). The others are given as written: the voice
  // reads the final text from where this one stops.
  const { complete } = completeSentences(streamed);
  if (!holdsUp(complete, request)) return undefined;
  return saysYesTooFreely(complete, request) ? "" : complete;
}
