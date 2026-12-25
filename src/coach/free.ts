import type { CriticalPowerModel } from "../engine/criticalPower";
import { maxPowerFor, shortLimitKnown, type ShortBests } from "../engine/shortEfforts";
import type { NearbyRider, RivalsSnapshot } from "../rivals/types";
import { holdSeconds } from "./hold";
import type { Language } from "./language";
import { MAX_DURATION_S } from "./live";

/**
 * A question the rules do not recognize ("Other" or a voice question). The model gets the rider's words with every
 * fact, plus a few numbers computed here, so it can answer without computing anything itself.
 */
export interface FreeFacts {
  /** The question, cleaned (see cleanQuestion) and with the names of nearby riders replaced. */
  question: string;
  /** Highest power for 1, 5 and 20 minutes from the current reserve, in watts. */
  maxPower1minW: number;
  maxPower5minW: number;
  maxPower20minW: number;
  /** Race only: highest power sustainable to the finish. */
  maxPowerToFinishW?: number;
  /** Seconds until the reserve is empty at the current 30-second power; absent at or below CP. */
  holdCurrentS?: number;
}

export const MAX_QUESTION_LENGTH = 160;

/** Letters, digits, spaces and the punctuation of a spoken or typed question; nothing that can carry markup. */
const DISALLOWED = /[^\p{L}\p{M}\p{N} .,;:!?'’"()%+\-/°]/gu;

/** "example.org/me", "www.example", "scheme://…", said or typed without a space inside. */
const WEB_ADDRESS = String.raw`(?:[a-z][a-z\d+.\-]*:\/\/|www\.)\S*|(?:[\p{L}\p{N}_\-]+\.)+(?:com|org|net|info|app|dev|io|fr|eu|uk|ca|ch|nl|gg|tv|cc)(?![\p{L}\p{N}])(?:[:/]\S*)?|(?:[\p{L}\p{N}_\-]+\.)+\p{L}{2,}\/\S+`;
/** An email address (also "me at example.org"), a web address, or a long run of digits (a phone or account number). */
const IDENTIFIERS = new RegExp(
  String.raw`\S*@\S*|\S+\s(?:at|arobase)\s(?=(?:${WEB_ADDRESS}))|(?<![\p{L}\p{N}])(?:${WEB_ADDRESS})|\p{Nd}(?:[\s.\-/()+]{0,3}\p{Nd}){7,}`,
  "giu",
);

/**
 * The question as it may be sent: no address or long number, allowed characters only, single spaces,
 * at most 160 characters. Cleaning a cleaned question changes nothing (the server checks it).
 */
export function cleanQuestion(text: string): string {
  const once = (t: string) =>
    t.replace(DISALLOWED, " ").replace(/\s+/g, " ").replace(IDENTIFIERS, " ").replace(/\s+/g, " ").trim().slice(0, MAX_QUESTION_LENGTH).trim();
  // Removing a character can join two pieces into a new address or number: clean until nothing changes.
  let out = once(text.replace(IDENTIFIERS, " "));
  for (let i = 0; i < 5; i++) {
    const next = once(out);
    if (next === out) break;
    out = next;
  }
  return out;
}

/** What separates the words of a name: "Jean-Pierre" is also typed "Jean Pierre". */
const BETWEEN_WORDS = String.raw`[\s.\-'’]+`;

/** "José" matches "Jose" and the other way round: a rider types names without accents, speech recognition adds them. */
const anyAccent = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .split(new RegExp(BETWEEN_WORDS))
    .filter(Boolean)
    .map((word) => [...word].map((c) => (/\p{L}/u.test(c) ? `${c}\\p{M}*` : c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join(""))
    .join(BETWEEN_WORDS);

/** Whole names only: "Al" is not in "rival". Longest first, so "Anna Smith" goes before "Anna". */
function namePattern(names: readonly (string | undefined)[]): RegExp | undefined {
  const known = names.flatMap((n) => (n && n.trim().length >= 2 ? [n.trim()] : []));
  if (known.length === 0) return undefined;
  const sorted = [...new Set(known)].sort((a, b) => b.length - a.length).map(anyAccent).filter(Boolean);
  if (sorted.length === 0) return undefined;
  const name = `(?:${sorted.join("|")})(?![\\p{L}\\p{M}\\p{N}])`;
  // Names in a row are one rider: a first name, then a last name.
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${name}(?:${BETWEEN_WORDS}${name})*`, "giu");
}

/** Shown in the table for a rider whose name is not known yet: "is the rider ahead strong?" does not name them. */
const NAMELESS = /^(?:rider|coureur)$/i;

/** True when the text holds one of these names. */
export function mentionsName(text: string, names: readonly (string | undefined)[]): boolean {
  return namePattern(names.filter((n) => n && !NAMELESS.test(n)))?.test(text.normalize("NFD")) ?? false;
}

/** Words of names that are ordinary words in a question, and say nothing of who it is about. */
const ORDINARY = /^(?:the|and|van|von|der|den|des|del|dos|les|une|est|que|qui|mon|par|for|can|how|you)$/i;
/** Last names that are also what one asks about a rider: "is the rider ahead strong?" is not about Neil Strong. */
const ALSO_ASKED = /^(?:strong|fort|power|long)$/i;

/** A name without its team: "Dupont [TBR]" is said "Dupont". */
const untagged = (name: string) => name.replace(/\[[^\]]*\]|\([^)]*\)/g, " ").trim();

/**
 * The rider a question names, if any. The full name is looked for before its parts: with two Maries around, "Marie
 * Dupont" is only one of them.
 */
export function riderNamed(question: string, riders: readonly NearbyRider[]): NearbyRider | undefined {
  const lastName = (r: NearbyRider) => untagged(r.lastName ?? "");
  const ways: readonly ((r: NearbyRider) => (string | undefined)[])[] = [
    (r) => [r.name, r.firstName && `${r.firstName} ${lastName(r)}`],
    (r) => [r.firstName],
    // "Le" and "Da" are last names too: as short as that, a word of the question is more likely the word.
    (r) => [lastName(r)].filter((name) => name.length >= 3 && !ORDINARY.test(name) && !ALSO_ASKED.test(name)),
  ];
  for (const names of ways) {
    const named = riders.find((r) => mentionsName(question, names(r)));
    if (named) return named;
  }
  return undefined;
}

/** A name as a question may say it: "Marie Dupont [TBR]" is also "Marie Dupont", "Marie" and "Dupont". */
function saidAs(name: string): string[] {
  const plain = untagged(name);
  const words = plain.split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length >= 3 && /\p{L}/u.test(w) && !ORDINARY.test(w));
  return [name, plain, ...words];
}

/** Replaces the names of nearby riders: they never leave the computer. */
export function withoutNames(text: string, names: readonly string[], replacement: string): string {
  const pattern = namePattern(names.flatMap(saidAs));
  // In a single pass, so a name is never looked for inside the replacement itself.
  return pattern ? text.normalize("NFD").replace(pattern, replacement).normalize("NFC") : text;
}

/** The question as it may be sent or saved: without the names of the riders around. */
export function withoutRiders(question: string, rivals: RivalsSnapshot | undefined, language: Language): string {
  const names = (rivals?.nearby ?? []).flatMap((r) => [r.name, r.firstName, r.lastName]).filter((n): n is string => !!n);
  return withoutNames(question, names, language === "fr" ? "le coureur" : "the rider");
}

export function buildFreeFacts(
  model: CriticalPowerModel,
  input: { question: string; balanceJ: number; avg30s?: number; remainingS?: number; bests?: ShortBests },
): FreeFacts {
  const forDuration = (s: number) => Math.round(maxPowerFor(model, input.balanceJ, s, input.bests));
  const facts: FreeFacts = {
    question: input.question,
    maxPower1minW: forDuration(60),
    maxPower5minW: forDuration(300),
    maxPower20minW: forDuration(1200),
  };
  if (input.remainingS !== undefined && input.remainingS > 0 && shortLimitKnown(input.remainingS, input.bests)) {
    facts.maxPowerToFinishW = forDuration(input.remainingS);
  }
  if (input.avg30s !== undefined) {
    const hold = holdSeconds(model, input.balanceJ, input.avg30s, input.bests);
    const holdS = Number.isFinite(hold) ? Math.round(hold) : undefined;
    if (holdS !== undefined && holdS <= MAX_DURATION_S) facts.holdCurrentS = holdS;
  }
  return facts;
}
