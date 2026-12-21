import type { CriticalPowerModel } from "../engine/criticalPower";
import { holdSeconds } from "./hold";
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

/** An email address, a web address, or a long run of digits (a phone or account number). */
const IDENTIFIERS = /\S*@\S*|\b(?:https?:\/\/|www\.)\S*|\d(?:[\s.\-]?\d){7,}/giu;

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

/** Replaces the names of nearby riders: they never leave the computer. */
export function withoutNames(text: string, names: readonly string[], replacement: string): string {
  // Longest first, in a single pass: "Anna Smith" before "Anna", and never inside the replacement itself.
  const sorted = [...new Set(names.map((n) => n.trim()).filter((n) => n.length >= 2))].sort((a, b) => b.length - a.length);
  if (sorted.length === 0) return text;
  const escaped = sorted.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${escaped.join("|")})(?![\\p{L}\\p{N}])`, "giu"), replacement);
}

export function buildFreeFacts(
  model: CriticalPowerModel,
  input: { question: string; balanceJ: number; avg30s?: number; remainingS?: number },
): FreeFacts {
  const usable = Math.max(input.balanceJ, 0);
  const forDuration = (s: number) => Math.round(model.cp + usable / s);
  const facts: FreeFacts = {
    question: input.question,
    maxPower1minW: forDuration(60),
    maxPower5minW: forDuration(300),
    maxPower20minW: forDuration(1200),
  };
  if (input.remainingS !== undefined && input.remainingS > 0) {
    facts.maxPowerToFinishW = forDuration(input.remainingS);
  }
  if (input.avg30s !== undefined) {
    const hold = holdSeconds(model, input.balanceJ, input.avg30s);
    const holdS = Number.isFinite(hold) ? Math.round(hold) : undefined;
    if (holdS !== undefined && holdS <= MAX_DURATION_S) facts.holdCurrentS = holdS;
  }
  return facts;
}
