import type { Prepared } from "../../../../src/coach/answer";
import type { Verdict } from "../../../../src/coach/decide";
import { faithful, faithfulSoFar } from "../../../../src/coach/guard";
import type { CoachRequest } from "../../../../src/coach/request";
import { isUnwellText } from "../../../../src/coach/unwell";
import type { RaceJournal } from "../../../shared/api";
import { t } from "../../../shared/i18n";

/** A repeat of the same question is ignored for this long while its answer is still pending. */
const REPEAT_ASK_MS = 1500;
/** An answer computed without an AI is never pending: two presses this close are one double click. */
const DOUBLE_PRESS_MS = 500;

/** The model got a figure or the decision wrong: the text computed by the code is the answer. */
const UNFAITHFUL = "The model's sentence did not match the facts";

/** A failure that took this long kept the rider waiting (a refusal or no network at all fails at once). */
const SLOW_FAILURE_MS = 3000;
/** After this many slow failures in a row, the model is left alone for a while: answers come at once, computed. */
const SLOW_FAILURES = 2;
const MODEL_PAUSE_MS = 60_000;

/** "Stop riding now", and call for help if it does not pass within a few minutes: for that long, nothing takes it back. */
const STOP_HOLDS_MS = 5 * 60_000;

export interface Exchange {
  /** When the question was asked, in race time (s). */
  at: number;
  /** Wall-clock time of the question (ms), used to tell whether the answer is still current. */
  atMs: number;
  /** The rider's feedback after the race. */
  useful?: boolean;
  question: string;
  /** The question as saved in the journal, when it named a rider around. */
  savedQuestion?: string;
  /** Text computed by the code, shown immediately. */
  quickText: string;
  verdict?: Verdict;
  refused?: boolean;
  /** `quickText` only says that the code cannot answer: not shown while the model is about to. */
  unanswered?: true;
  /** The coach's sentence (Haiku), updated while streaming, then final. */
  text?: string;
  error?: string;
  /** Time from question to final answer, in milliseconds. */
  ms?: number;
  /** Local Whisper transcription time (voice questions only), in milliseconds. */
  transcribeMs?: number;
  /** Asked before a restart and restored with the race: never read aloud again, never waited for. */
  restored?: boolean;
}

export interface AskOptions {
  transcribeMs?: number;
  targetRiderId?: string;
}

export interface QuestionsOptions {
  /** Computes the facts of the answer, as the ride stands at `nowMs`. */
  prepare: (question: string, nowMs: number, targetRiderId: string | undefined) => Prepared;
  /** The question without the names of the riders around: they are never saved. */
  withoutRiders: (question: string) => string;
  /** Elapsed race time (s). */
  elapsedS: () => number;
  onChange: () => void;
  /** Saves the race in progress at once. */
  save: () => void;
  /** False without an AI that answers during a race (setting): the computed text is the answer, nothing is asked nor waited for. */
  phrased: boolean;
}

/** The questions asked during the race and their answers, streamed ones included. */
export class Questions {
  /** Latest first. */
  readonly exchanges: Exchange[] = [];
  /** When the last answer to a question arrived (ms): alerts let it sink in. */
  lastAnswerMs: number | undefined;
  private readonly pendingStreams = new Map<string, { exchange: Exchange; request: CoachRequest; refuse: () => void }>();
  private reqCounter = 0;
  private lastTargetRiderId: string | undefined;
  private slowFailures = 0;
  private modelPausedAtMs: number | undefined;
  /** The last time the rider said they feel unwell, and what they were told. */
  private stopSaid: { atMs: number; text: string } | undefined;

  constructor(private readonly o: QuestionsOptions) {}

  /** Puts back the questions of a race saved before a restart; its race clock started at `clockStartMs`. */
  restore(saved: RaceJournal["exchanges"], clockStartMs: number): void {
    for (const e of saved) {
      if (isUnwellText(e.quickText)) this.stopSaid = { atMs: clockStartMs + e.atS * 1000, text: e.quickText };
      this.exchanges.unshift({
        at: e.atS,
        atMs: clockStartMs + e.atS * 1000,
        question: e.question,
        quickText: e.quickText,
        ...(e.text !== undefined && { text: e.text }),
        ...(isVerdict(e.verdict) && { verdict: e.verdict }),
        ...(e.refused !== undefined && { refused: e.refused }),
        ...(e.ms !== undefined && { ms: e.ms }),
        ...(e.transcribeMs !== undefined && { transcribeMs: e.transcribeMs }),
        ...(e.useful !== undefined && { useful: e.useful }),
        restored: true,
      });
    }
  }

  /** The questions as saved in the journal, oldest first. */
  journal(): RaceJournal["exchanges"] {
    return [...this.exchanges].reverse().map((e) => ({
      atS: Math.round(e.at),
      question: e.savedQuestion ?? e.question,
      quickText: e.quickText,
      ...(e.text !== undefined && { text: e.text }),
      ...(e.verdict !== undefined && { verdict: e.verdict }),
      ...(e.refused !== undefined && { refused: e.refused }),
      ...(e.ms !== undefined && { ms: Math.round(e.ms) }),
      ...(e.transcribeMs !== undefined && { transcribeMs: Math.round(e.transcribeMs) }),
      ...(e.useful !== undefined && { useful: e.useful }),
    }));
  }

  /** The last question still waits for its answer. */
  get pending(): boolean {
    const last = this.exchanges[0];
    return last !== undefined && last.ms === undefined && !last.restored;
  }

  /** The rider said they feel unwell, was told to stop riding, and has asked nothing since. */
  get toldToStop(): boolean {
    const last = this.exchanges[0];
    return last !== undefined && isUnwellText(last.quickText);
  }

  /** Privacy: forgets what the pending answers are about, and ignores their streams. */
  clearPending(): void {
    this.pendingStreams.clear();
  }

  /** A piece of a streamed answer. */
  onDelta(requestId: string, text: string): void {
    const stream = this.pendingStreams.get(requestId);
    if (!stream) return;
    // Shown and read sentence by sentence, each one checked against the facts first (see src/coach/guard.ts).
    const checked = faithfulSoFar(text, stream.request);
    if (checked === undefined) {
      this.pendingStreams.delete(requestId);
      stream.refuse();
    }
    if (!checked || checked === stream.exchange.text) return;
    stream.exchange.text = checked;
    this.o.onChange();
  }

  async ask(question: string, options?: AskOptions): Promise<Exchange> {
    const t0 = performance.now();
    const now = Date.now();
    const repeated = this.repeated(question, now, options?.targetRiderId);
    if (repeated) return repeated;
    const prepared = this.prepare(question, now, options?.targetRiderId);
    const savedQuestion = this.o.withoutRiders(question);
    const ex: Exchange = {
      at: this.o.elapsedS(),
      atMs: now,
      question,
      ...(savedQuestion !== question && { savedQuestion }),
      quickText: prepared.kind === "ready" ? prepared.quickText : prepared.text,
      ...(options?.transcribeMs !== undefined && { transcribeMs: options.transcribeMs }),
    };
    this.exchanges.unshift(ex);
    this.lastTargetRiderId = options?.targetRiderId;
    if (prepared.kind === "refuse") ex.refused = true;
    else if (prepared.kind === "ready") {
      if (prepared.verdict) ex.verdict = prepared.verdict;
      if (prepared.unanswered) ex.unanswered = true;
      if (this.o.phrased) {
        this.o.save();
        this.o.onChange();
        await this.phrase(ex, prepared.request, prepared.note);
        // The model has answered what the code could not: there is no computed answer left to show under its own.
        if (ex.unanswered && ex.text !== undefined) ex.quickText = ex.text;
      }
    }
    ex.ms = performance.now() - t0 + (options?.transcribeMs ?? 0);
    this.lastAnswerMs = Date.now();
    this.o.onChange();
    this.o.save();
    return ex;
  }

  /** The same question asked again while its answer is on its way, or pressed twice in one gesture. */
  private repeated(question: string, now: number, targetRiderId: string | undefined): Exchange | undefined {
    const prev = this.exchanges[0];
    const sinceMs = now - (prev?.atMs ?? 0);
    const same =
      prev &&
      !prev.restored &&
      sinceMs >= 0 &&
      sinceMs < (prev.ms === undefined ? REPEAT_ASK_MS : DOUBLE_PRESS_MS) &&
      prev.question.trim().toLowerCase() === question.trim().toLowerCase() &&
      this.lastTargetRiderId === targetRiderId;
    return same ? prev : undefined;
  }

  private prepare(question: string, now: number, targetRiderId: string | undefined): Prepared {
    try {
      return this.afterStop(this.o.prepare(question, now, targetRiderId), now);
    } catch (e) {
      console.error("Could not prepare answer:", e);
      return { kind: "refuse", text: t("Could not compute an answer.") };
    }
  }

  /** The reserve knows nothing of a chest that hurts: soon after "stop riding now", a question about pushing gets it again. */
  private afterStop(prepared: Prepared, nowMs: number): Prepared {
    if (prepared.kind !== "ready") {
      if (isUnwellText(prepared.text)) this.stopSaid = { atMs: nowMs, text: prepared.text };
      return prepared;
    }
    const { kind } = prepared.request;
    const pushing = kind === "attack" || kind === "bridge" || kind === "hold";
    if (!pushing || !this.stopSaid || nowMs - this.stopSaid.atMs >= STOP_HOLDS_MS) return prepared;
    return { kind: "alone", text: this.stopSaid.text };
  }

  /** Has the model phrase the answer; the text computed by the code stays when it fails. */
  private async phrase(ex: Exchange, request: CoachRequest, note: string | undefined): Promise<void> {
    if (this.modelPaused()) {
      ex.error = "The model was too slow a moment ago";
      return;
    }
    const requestId = `req-${++this.reqCounter}`;
    // One wrong sentence is enough: the computed answer is given at once, without waiting for the rest.
    const refused = new Promise<{ text?: string; error: string }>((resolve) => {
      this.pendingStreams.set(requestId, { exchange: ex, request, refuse: () => resolve({ error: UNFAITHFUL }) });
    });
    const startedAt = performance.now();
    try {
      const r = await Promise.race([window.coach.phrase(request, requestId), refused]);
      if (r.text && faithful(r.text, request)) ex.text = note ? `${r.text} ${note}` : r.text;
      else if (r.text) {
        delete ex.text;
        ex.error = UNFAITHFUL;
      } else {
        delete ex.text;
        ex.error = r.error ?? "No response from the server";
      }
    } catch (e) {
      delete ex.text;
      ex.error = e instanceof Error ? e.message : String(e);
    } finally {
      this.pendingStreams.delete(requestId);
      this.noteModel(ex.error === undefined, performance.now() - startedAt);
    }
  }

  /** The pause ends by itself: the next question tries the model again, once. */
  private modelPaused(): boolean {
    if (this.modelPausedAtMs === undefined) return false;
    const sinceMs = Date.now() - this.modelPausedAtMs;
    if (sinceMs >= 0 && sinceMs < MODEL_PAUSE_MS) return true;
    this.modelPausedAtMs = undefined;
    return false;
  }

  private noteModel(answered: boolean, tookMs: number): void {
    if (answered) this.slowFailures = 0;
    else if (tookMs >= SLOW_FAILURE_MS && ++this.slowFailures >= SLOW_FAILURES) this.modelPausedAtMs = Date.now();
  }
}

export const isVerdict = (value: string | undefined): value is Verdict => value === "go" || value === "partial" || value === "no";
