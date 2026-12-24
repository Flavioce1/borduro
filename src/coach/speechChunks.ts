import type { Language } from "./language";
import { toSpokenText } from "./spoken";

/**
 * Cuts spoken text into the pieces a voice reads one after the other.
 *
 * A neural voice synthesizes a whole piece before the first sound, so the first piece sets the delay before
 * the coach starts talking: it is kept short (the first sentence, or its first clause when the sentence is
 * long), and each next piece is synthesized while the one before it plays. "Yes:" is heard in a quarter of a
 * second, too short to synthesize a long clause: the piece after a short opening is kept short too, or the coach
 * would fall silent after its first word.
 */

/**
 * End of a sentence: ., ! or ? (or …), then a closing quote or bracket if any (French puts a space before »),
 * then a space, so a decimal point ("3.5") never ends one.
 */
const SENTENCE_END = /(?<=[.!?…](?:\s?["»”)])?)\s+(?=[^\s»”)])/gu;
/** A clause break inside a sentence: a comma, semicolon or colon followed by a space. */
const CLAUSE_BREAK = /(?<=[,;:])\s+/gu;

/** An opening of at most this many words plays for less time than a long clause takes to synthesize. */
const SHORT_OPENING_WORDS = 3;

/** Words as the voice will say them: a figure ("340") is read as several words, the " :" of French as none. */
const words = (text: string) =>
  text
    .split(/\s+/)
    .filter((word) => /[\p{L}\d]/u.test(word))
    .reduce((sum, word) => sum + (/\d{3,}/.test(word) ? 3 : /\d{2}/.test(word) ? 2 : 1), 0);

/** Sentences of the text, each with its final punctuation. */
export function splitSentences(text: string): string[] {
  return text
    .split(SENTENCE_END)
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface ChunkOptions {
  /**
   * A first sentence longer than this (in spoken words) is cut at its first clause break that leaves at least
   * 3 words after it ("Partly: three hundred watts for two minutes." gives "Partly:" then the rest). After a short
   * opening, the rest is cut once more, at a clause break with at least 3 words on both sides.
   */
  firstMaxWords?: number;
}

/**
 * The pieces to synthesize, in order: one per sentence, with the first sentence cut at a clause break when it
 * is long. Very short sentences ("Yes.") are kept whole: the voice reads them in a blink.
 */
export function speechChunks(text: string, options: ChunkOptions = {}): string[] {
  const firstMaxWords = options.firstMaxWords ?? 8;
  const sentences = splitSentences(text);
  const first = sentences[0];
  if (first === undefined || words(first) <= firstMaxWords) return sentences;
  const [head, rest] = cutClause(first, 1);
  if (rest === undefined) return sentences;
  const next = words(head) <= SHORT_OPENING_WORDS ? cutClause(rest, 3) : [rest];
  return [head, ...next, ...sentences.slice(1)];
}

/** The text cut at its first clause break with at least `minHead` words before it and 3 after, or left whole. */
function cutClause(text: string, minHead: number): [string] | [head: string, rest: string] {
  for (const match of text.matchAll(CLAUSE_BREAK)) {
    const head = text.slice(0, match.index).trim();
    const rest = text.slice(match.index + match[0].length).trim();
    if (words(head) >= minHead && words(rest) >= 3) return [head, rest];
  }
  return [text];
}

/** The text as the voice will read it, cut into pieces; only the first piece of an utterance is kept short. */
export function spokenPieces(text: string, language: Language, first = true): string[] {
  const clean = toSpokenText(text, language);
  return first ? speechChunks(clean) : splitSentences(clean);
}

/**
 * For an answer still streaming in: the part that ends with a complete sentence (safe to start reading), and
 * the part still being written. A sentence counts as complete once the next one has started, so "3." in
 * "3.5 km" is never mistaken for an end.
 */
export function completeSentences(streamed: string): { complete: string; pending: string } {
  let end = 0;
  for (const match of streamed.matchAll(SENTENCE_END)) end = (match.index ?? 0) + match[0].length;
  return { complete: streamed.slice(0, end).trim(), pending: streamed.slice(end) };
}
