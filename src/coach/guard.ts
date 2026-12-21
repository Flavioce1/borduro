import type { Language } from "./language";
import { buildMessage } from "./prompt";
import type { CoachRequest } from "./request";
import { splitSentences } from "./speechChunks";

/**
 * Checks what the model wrote before the rider sees or hears it. The code computes and the model phrases: a sentence
 * with a figure the facts do not contain, or that says the opposite of the computed decision, is not the coach's
 * answer, and the text computed by the code is used instead.
 * Figures written in words and a figure used for the wrong thing cannot be caught this way.
 */

/** Numbers the answer may use: every number in the message, and durations as whole minutes. */
export function allowedNumbers(request: CoachRequest): number[] {
  const message = buildMessage(request);
  const out = [...message.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  for (const m of message.matchAll(/(\d+) min (\d+) s/g)) {
    const total = Number(m[1]) * 60 + Number(m[2]);
    out.push(Math.round(total / 60), Math.floor(total / 60), Math.ceil(total / 60), Math.round((total / 3600) * 10) / 10);
  }
  return out;
}

/** Figures of a sentence; "1,200" (English) and "1 200" (French) are one number, "4,2" is a decimal. */
function numbersIn(text: string): number[] {
  return [...text.matchAll(/\d{1,3}(?:[,\u00a0\u202f ]\d{3})+(?!\d)|\d+(?:[.,]\d+)?/g)].map(([n]) =>
    /[,\u00a0\u202f ]\d{3}$/.test(n) ? Number(n.replace(/\D/g, "")) : Number(n.replace(",", ".")),
  );
}

/** Figures of the answer that the facts do not contain (2 % rounding allowed). */
export function inventedNumbers(text: string, request: CoachRequest): number[] {
  const allowed = allowedNumbers(request);
  return numbersIn(text).filter((n) => !allowed.some((a) => Math.abs(n - a) <= Math.max(0.5, 0.02 * a)));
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
  // The last sentence may still be growing ("at 3" before "at 320 watts").
  const complete = splitSentences(streamed).slice(0, -1).join(" ");
  return faithful(complete, request) ? complete : undefined;
}
