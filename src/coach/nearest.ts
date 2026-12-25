/**
 * The question that looks most like the one just asked, among labelled examples (questionExamples.json).
 *
 * Riders find wordings no list of phrases holds: "twelve more minutes like this, will I cope?". When no rule of
 * intents.ts matches, the closest examples say what the question is about, if they are close enough and agree.
 * Nothing is trained: a question the coach did not understand is taught by adding it to the examples.
 *
 * Closeness is the cosine of two vectors of counts, one of words and pairs of words, one of groups of 3 and 4 letters
 * (which survive a word misspelt or cut), where rare terms weigh more (TF-IDF).
 */
import type { Intent } from "./questions";

export interface Example {
  /** As given by `readableQuestion` (heard.ts). */
  text: string;
  intent: Intent;
}

/** How many examples vote, and how sure the vote must be. Chosen on questions written after the examples. */
const VOTERS = 3;
const SURE = 0.35;
/** One or two words say too little to be compared. */
const FEWEST_WORDS = 3;

function wordTerms(text: string): string[] {
  const words = text.match(/[a-z0-9']+/g) ?? [];
  return [...words, ...words.slice(1).map((word, i) => `${words[i]} ${word}`)];
}
function letterTerms(text: string): string[] {
  const words = (text.match(/[a-z0-9']+/g) ?? []).map((word) => ` ${word} `);
  return words.flatMap((word) => [3, 4].flatMap((n) => Array.from({ length: Math.max(0, word.length - n + 1) }, (_, i) => word.slice(i, i + n))));
}
/** Any number is the same number: "at 280 W" is close to "at 320 W". */
const anyNumber = (text: string) => text.replace(/\d+(?:[.,]\d+)?/g, "0");

type Vector = ReadonlyMap<string, number>;

class Terms {
  private readonly seenIn = new Map<string, number>();
  private readonly examples: Vector[];

  constructor(private readonly termsOf: (text: string) => string[], private readonly texts: readonly string[]) {
    const all = texts.map((text) => termsOf(anyNumber(text)));
    for (const terms of all) for (const term of new Set(terms)) this.seenIn.set(term, (this.seenIn.get(term) ?? 0) + 1);
    this.examples = all.map((terms) => this.vector(terms));
  }

  private vector(terms: readonly string[]): Vector {
    const counts = new Map<string, number>();
    for (const term of terms) if (this.seenIn.has(term)) counts.set(term, (counts.get(term) ?? 0) + 1);
    const weight = (term: string, count: number) => (1 + Math.log(count)) * (1 + Math.log((1 + this.texts.length) / (1 + (this.seenIn.get(term) ?? 0))));
    const weights = [...counts].map(([term, count]) => [term, weight(term, count)] as const);
    const length = Math.hypot(...weights.map(([, value]) => value));
    return new Map(weights.map(([term, value]) => [term, value / length]));
  }

  /** How close a text is to each example, from 0 to 1. */
  closeness(text: string): number[] {
    const asked = this.vector(this.termsOf(anyNumber(text)));
    return this.examples.map((example) => {
      let sum = 0;
      for (const [term, value] of asked) sum += value * (example.get(term) ?? 0);
      return sum;
    });
  }
}

/** Reads a question from its closest examples; undefined when none is close, or when they disagree. */
export function nearestTo(examples: readonly Example[]): (q: string, except?: string) => Intent | undefined {
  const texts = examples.map((e) => e.text);
  const words = new Terms(wordTerms, texts);
  const letters = new Terms(letterTerms, texts);
  return (q, except) => {
    if ((q.match(/[a-z0-9']+/g) ?? []).length < FEWEST_WORDS) return undefined;
    const byLetters = letters.closeness(q);
    const voters = words
      .closeness(q)
      .map((close, i) => ({ close: (close + (byLetters[i] ?? 0)) / 2, example: examples[i] }))
      .filter((v): v is { close: number; example: Example } => v.example !== undefined && v.example.text !== except)
      .sort((a, b) => b.close - a.close)
      .slice(0, VOTERS);
    const votes = new Map<Intent, number>();
    for (const { close, example } of voters) votes.set(example.intent, (votes.get(example.intent) ?? 0) + close ** 2);
    const [best] = [...votes].sort((a, b) => b[1] - a[1]);
    const total = [...votes.values()].reduce((sum, vote) => sum + vote, 0);
    if (!best || total === 0) return undefined;
    return (best[1] / total) * (voters[0]?.close ?? 0) >= SURE ? best[0] : undefined;
  };
}
