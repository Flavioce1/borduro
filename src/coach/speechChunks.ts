/**
 * Cuts spoken text into the pieces a voice reads one after the other.
 *
 * A neural voice synthesizes a whole piece before the first sound, so the first piece sets the delay before
 * the coach starts talking: it is kept short (the first sentence, or its first clause when the sentence is
 * long), and the next pieces are synthesized while the first one plays. The voice reads a short opening
 * ("Partly:", "Yes,") for longer than it takes to synthesize the next piece, so the cut leaves no gap.
 */

/**
 * End of a sentence: ., ! or ? (or …), then a closing quote or bracket if any (French puts a space before »),
 * then a space, so a decimal point ("3.5") never ends one.
 */
const SENTENCE_END = /(?<=[.!?…](?:\s?["»”)])?)\s+(?=[^\s»”)])/gu;
/** A clause break inside a sentence: a comma, semicolon or colon followed by a space. */
const CLAUSE_BREAK = /(?<=[,;:])\s+/gu;

/** Words as the voice will say them: a figure ("340") is read as several words. */
const words = (text: string) =>
  text
    .split(/\s+/)
    .filter(Boolean)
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
   * 3 words after it ("Partly: three hundred watts for two minutes." gives "Partly:" then the rest).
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
  const head = firstClause(first);
  return head ? [head, first.slice(head.length).trim(), ...sentences.slice(1)] : sentences;
}

function firstClause(sentence: string): string | undefined {
  for (const match of sentence.matchAll(CLAUSE_BREAK)) {
    const head = sentence.slice(0, match.index).trim();
    const tail = sentence.slice(match.index + match[0].length);
    if (words(head) >= 1 && words(tail) >= 3) return head;
  }
  return undefined;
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
