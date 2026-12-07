/**
 * The order in which the coach's sentences are spoken, whatever the voice.
 *
 * - One utterance at a time: starting a new one interrupts the current one (a new answer cuts an alert),
 *   and stop() silences everything.
 * - An utterance is a list of pieces (sentences). Pieces can still be added while it plays, so an answer
 *   that streams in is read sentence by sentence; it ends when end() is called and the last piece is heard.
 * - While a piece plays, the next one is prepared (a neural voice synthesizes it), so there is no gap.
 * - When the engine fails to prepare a piece, the rest of the utterance goes to the fallback engine
 *   (the system voice): the rider hears the coach either way.
 *
 * No browser API is used here, so the behaviour is unit-tested (tests/speechQueue.test.ts).
 */

export interface PlayHandle {
  /** Settles when the piece has been heard, or was stopped. */
  done: Promise<void>;
  stop(): void;
}

export interface SpeechEngine {
  /** Gets a piece ready (synthesis happens here) and returns how to play it; rejects when it cannot. */
  prepare(text: string): Promise<() => PlayHandle>;
}

export interface Engines {
  primary: SpeechEngine;
  /** Used for the rest of an utterance when the primary engine fails. */
  fallback?: SpeechEngine;
}

export interface Utterance {
  /** Adds pieces to read after those already queued; ignored once the utterance was ended or interrupted. */
  add(pieces: readonly string[]): void;
  /** No more pieces will come: the utterance finishes after the last one. */
  end(): void;
  /** True once interrupted, or once every piece was heard after end(). */
  readonly finished: boolean;
}

export interface SpeechQueueOptions {
  /** Engines for a new utterance (chosen when it starts, from the settings and what is available). */
  engines: () => Engines;
  /** The coach starts or stops speaking (interface sounds keep quiet meanwhile). */
  onActivity?: (speaking: boolean) => void;
  /** The primary engine failed and the fallback took over. */
  onFallback?: (error: unknown) => void;
}

type Prepared = (() => PlayHandle) | undefined;

class Run implements Utterance {
  private pieces: string[] = [];
  private prepared = new Map<number, Promise<Prepared>>();
  private next = 0;
  private ended = false;
  private stopped = false;
  private done = false;
  private playing: PlayHandle | undefined;
  private wake: (() => void) | undefined;
  private engine: SpeechEngine;
  private fallback: SpeechEngine | undefined;

  constructor(engines: Engines, private readonly onFallback: (error: unknown) => void, private readonly onFinish: (run: Run) => void) {
    this.engine = engines.primary;
    this.fallback = engines.fallback;
    void this.loop();
  }

  get finished(): boolean {
    return this.done;
  }

  add(pieces: readonly string[]): void {
    if (this.stopped || this.ended) return;
    const clean = pieces.map((piece) => piece.trim()).filter(Boolean);
    if (!clean.length) return;
    this.pieces.push(...clean);
    // Prepare the piece after the one playing now, so it is ready when the voice gets there.
    if (this.playing) this.prepare(this.next + 1);
    this.wakeUp();
  }

  end(): void {
    this.ended = true;
    this.wakeUp();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.playing?.stop();
    this.wakeUp();
  }

  private wakeUp(): void {
    const wake = this.wake;
    this.wake = undefined;
    wake?.();
  }

  private prepare(index: number): Promise<Prepared> | undefined {
    const text = this.pieces[index];
    if (text === undefined) return undefined;
    let pending = this.prepared.get(index);
    if (!pending) {
      const engine = this.engine;
      pending = engine.prepare(text).catch(async (error: unknown) => {
        if (this.stopped) return undefined;
        const fallback = this.fallback;
        // The first failure switches the rest of the utterance to the fallback; pieces already being
        // prepared by the failing engine are prepared again by the fallback.
        if (fallback && this.engine === engine) {
          this.engine = fallback;
          this.fallback = undefined;
          for (const key of [...this.prepared.keys()]) if (key > index) this.prepared.delete(key);
          this.onFallback(error);
        }
        if (this.engine === engine) return undefined;
        return this.engine.prepare(text).catch(() => undefined);
      });
      this.prepared.set(index, pending);
    }
    return pending;
  }

  private async loop(): Promise<void> {
    while (!this.stopped) {
      if (this.next < this.pieces.length) {
        const index = this.next;
        const play = await this.prepare(index);
        if (this.stopped) break;
        if (play) {
          let handle: PlayHandle | undefined;
          try {
            handle = play();
          } catch {
            handle = undefined;
          }
          if (handle) {
            this.playing = handle;
            this.prepare(index + 1);
            await handle.done.catch(() => undefined);
            this.playing = undefined;
          }
        }
        this.prepared.delete(index);
        this.next = index + 1;
      } else if (this.ended) {
        break;
      } else {
        await new Promise<void>((resolve) => {
          this.wake = resolve;
        });
      }
    }
    this.done = true;
    this.onFinish(this);
  }
}

export class SpeechQueue {
  private current: Run | undefined;

  constructor(private readonly options: SpeechQueueOptions) {}

  /** True from the start of an utterance until it is heard to the end or stopped (synthesis included). */
  get speaking(): boolean {
    return this.current !== undefined;
  }

  /** Starts an utterance, interrupting the current one. */
  start(): Utterance {
    const previous = this.current;
    const run = new Run(
      this.options.engines(),
      (error) => this.options.onFallback?.(error),
      (finished) => {
        if (this.current !== finished) return;
        this.current = undefined;
        this.options.onActivity?.(false);
      },
    );
    this.current = run;
    // The previous utterance finishes without reporting silence: the coach keeps speaking.
    previous?.stop();
    if (!previous) this.options.onActivity?.(true);
    return run;
  }

  /** Speaks these pieces, interrupting what was being said. */
  speak(pieces: readonly string[]): Utterance {
    const utterance = this.start();
    utterance.add(pieces);
    utterance.end();
    return utterance;
  }

  /** Silences the coach. */
  stop(): void {
    const run = this.current;
    if (!run) return;
    this.current = undefined;
    run.stop();
    this.options.onActivity?.(false);
  }
}
