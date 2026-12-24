import type { Exchange } from "./questions";
import type { SpokenStream } from "./speech";

/** An answer is about the moment it was asked: older than this, it is no longer read (nor shown as current). */
export const FRESH_MS = 60_000;

/**
 * Reads the last answer aloud while it is still being written: the coach starts talking as soon as the first sentence
 * is there, and the voice prepares the next ones while it speaks.
 */
export class AnswerReader {
  /** The answer being read: which one, what was already given to the voice, and whether it is all there. */
  private current: { atMs: number; stream: SpokenStream; said: string; ended: boolean } | undefined;

  constructor(private readonly start: () => SpokenStream) {}

  /** The answer as it stands. Until `ms` is known, its text only holds whole sentences, already checked (see Questions). */
  follow(answer: Exchange, nowMs = Date.now()): void {
    // An answer restored with a resumed race was heard before the restart.
    if (answer.restored) return;
    const done = answer.ms !== undefined;
    const text = (done ? (answer.text ?? answer.quickText) : answer.text)?.trim();
    if (!text) return;
    let current = this.current?.atMs === answer.atMs ? this.current : undefined;
    if (current?.ended) return;
    if (current && !text.startsWith(current.said)) {
      // The final text differs from what streamed (a sentence that did not match the facts): read the final one.
      if (!done) return;
      current = undefined;
    }
    if (!current) {
      // The voice was off when the answer came.
      if (nowMs - answer.atMs > FRESH_MS) return;
      current = { atMs: answer.atMs, stream: this.start(), said: "", ended: false };
      this.current = current;
    }
    current.stream.add(text.slice(current.said.length));
    current.said = text;
    if (done) {
      current.stream.end();
      current.ended = true;
    }
  }

  /** The rider turned the voice off: the rest of this answer stays unread. */
  silence(): void {
    if (this.current) this.current.ended = true;
  }
}
