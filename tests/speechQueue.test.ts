import { describe, expect, it, vi } from "vitest";
import { FIRST_AUDIO_TIMEOUT_MS, SpeechQueue, type PlayHandle, type SpeechEngine } from "../app/renderer/src/race/speechQueue";

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** An engine that records what it prepares and plays; each piece plays until finish() or stop(). */
function fakeEngine(name: string, failOn: (text: string) => boolean = () => false) {
  const prepared: string[] = [];
  const played: string[] = [];
  const stopped: string[] = [];
  const playing = new Map<string, () => void>();
  const engine: SpeechEngine = {
    prepare: async (text) => {
      prepared.push(text);
      await Promise.resolve();
      if (failOn(text)) throw new Error(`${name} cannot read ${text}`);
      return (): PlayHandle => {
        played.push(text);
        let settle: () => void = () => undefined;
        const done = new Promise<void>((resolve) => {
          settle = resolve;
        });
        playing.set(text, () => {
          playing.delete(text);
          settle();
        });
        return {
          done,
          stop: () => {
            stopped.push(text);
            playing.get(text)?.();
          },
        };
      };
    },
  };
  /** The piece now playing is heard to its end. */
  const finish = async (text: string) => {
    playing.get(text)?.();
    await flush();
  };
  return { engine, prepared, played, stopped, finish };
}

function queueWith(primary: SpeechEngine, fallback?: SpeechEngine, firstAudioTimeoutMs?: number) {
  const activity: boolean[] = [];
  const fallbacks: unknown[] = [];
  const queue = new SpeechQueue({
    engines: () => ({ primary, fallback, firstAudioTimeoutMs }),
    onActivity: (speaking) => activity.push(speaking),
    onFallback: (error) => fallbacks.push(error),
  });
  return { queue, activity, fallbacks };
}

describe("speech queue", () => {
  it("reads the pieces in order and prepares the next one while a piece plays", async () => {
    const voice = fakeEngine("neural");
    const { queue, activity } = queueWith(voice.engine);
    queue.speak(["One.", "Two.", "Three."]);
    await flush();
    expect(voice.played).toEqual(["One."]);
    expect(voice.prepared).toEqual(["One.", "Two."]);
    await voice.finish("One.");
    expect(voice.played).toEqual(["One.", "Two."]);
    expect(voice.prepared).toEqual(["One.", "Two.", "Three."]);
    await voice.finish("Two.");
    await voice.finish("Three.");
    expect(voice.played).toEqual(["One.", "Two.", "Three."]);
    expect(queue.speaking).toBe(false);
    expect(activity).toEqual([true, false]);
  });

  it("counts as speaking while the first piece is still being synthesized", async () => {
    const voice = fakeEngine("neural");
    const { queue } = queueWith(voice.engine);
    queue.speak(["One."]);
    expect(queue.speaking).toBe(true);
    await flush();
    await voice.finish("One.");
    expect(queue.speaking).toBe(false);
  });

  it("reads a streamed answer as its sentences arrive, and ends only when told", async () => {
    const voice = fakeEngine("neural");
    const { queue, activity } = queueWith(voice.engine);
    const utterance = queue.start();
    utterance.add(["First."]);
    await flush();
    await voice.finish("First.");
    // Waiting for the next sentence: still speaking, so alerts and sounds hold back.
    expect(queue.speaking).toBe(true);
    utterance.add(["Second."]);
    await flush();
    expect(voice.played).toEqual(["First.", "Second."]);
    utterance.end();
    await voice.finish("Second.");
    expect(utterance.finished).toBe(true);
    expect(queue.speaking).toBe(false);
    expect(activity).toEqual([true, false]);
  });

  it("prepares a sentence added while another plays, so there is no gap", async () => {
    const voice = fakeEngine("neural");
    const { queue } = queueWith(voice.engine);
    const utterance = queue.start();
    utterance.add(["First."]);
    await flush();
    utterance.add(["Second."]);
    await flush();
    expect(voice.prepared).toEqual(["First.", "Second."]);
    expect(voice.played).toEqual(["First."]);
  });

  it("cuts the current utterance when a new one starts, without reporting silence in between", async () => {
    const voice = fakeEngine("neural");
    const { queue, activity } = queueWith(voice.engine);
    queue.speak(["Alert.", "More alert."]);
    await flush();
    queue.speak(["Answer."]);
    await flush();
    expect(voice.stopped).toEqual(["Alert."]);
    expect(voice.played).toEqual(["Alert.", "Answer."]);
    await voice.finish("Answer.");
    expect(voice.played).not.toContain("More alert.");
    expect(activity).toEqual([true, false]);
  });

  it("stops everything on stop(), and ignores what is added afterwards", async () => {
    const voice = fakeEngine("neural");
    const { queue, activity } = queueWith(voice.engine);
    const utterance = queue.start();
    utterance.add(["One."]);
    await flush();
    queue.stop();
    expect(voice.stopped).toEqual(["One."]);
    expect(queue.speaking).toBe(false);
    utterance.add(["Two."]);
    await flush();
    expect(voice.played).toEqual(["One."]);
    expect(activity).toEqual([true, false]);
  });

  it("hands the rest of the utterance to the fallback voice when the neural voice fails", async () => {
    const neural = fakeEngine("neural", (text) => text === "Two.");
    const system = fakeEngine("system");
    const { queue, fallbacks } = queueWith(neural.engine, system.engine);
    queue.speak(["One.", "Two.", "Three."]);
    await flush();
    await neural.finish("One.");
    await flush();
    expect(system.played).toEqual(["Two."]);
    await system.finish("Two.");
    await system.finish("Three.");
    expect(neural.played).toEqual(["One."]);
    expect(system.played).toEqual(["Two.", "Three."]);
    expect(fallbacks).toHaveLength(1);
    expect(queue.speaking).toBe(false);
  });

  it("falls back from the very first piece, so the rider always hears the coach", async () => {
    const neural = fakeEngine("neural", () => true);
    const system = fakeEngine("system");
    const { queue } = queueWith(neural.engine, system.engine);
    queue.speak(["Only."]);
    await flush();
    await flush();
    expect(system.played).toEqual(["Only."]);
  });

  it("skips a piece no engine can read instead of getting stuck", async () => {
    const neural = fakeEngine("neural", () => true);
    const { queue } = queueWith(neural.engine);
    queue.speak(["One.", "Two."]);
    await flush();
    await flush();
    expect(queue.speaking).toBe(false);
  });

  it("falls back after the first-audio timeout when neural stalls, frees the queue, and tries neural again next phrase", async () => {
    vi.useFakeTimers();
    try {
      const neuralPrepared: string[] = [];
      const neuralPlayed: string[] = [];
      const systemPlayed: string[] = [];
      const aborts: boolean[] = [];
      let stall = true;
      const neural: SpeechEngine = {
        prepare: (text, signal) => {
          neuralPrepared.push(text);
          if (stall) {
            return new Promise<() => PlayHandle>(() => {
              signal.addEventListener("abort", () => aborts.push(true), { once: true });
            });
          }
          return Promise.resolve(() => {
            neuralPlayed.push(text);
            return { done: Promise.resolve(), stop: () => undefined };
          });
        },
      };
      const system: SpeechEngine = {
        prepare: async (text) => () => {
          systemPlayed.push(text);
          return { done: Promise.resolve(), stop: () => undefined };
        },
      };
      const { queue, fallbacks } = queueWith(neural, system, FIRST_AUDIO_TIMEOUT_MS);

      queue.speak(["One.", "Two."]);
      await vi.advanceTimersByTimeAsync(2999);
      expect(systemPlayed).toEqual([]);
      expect(queue.speaking).toBe(true);

      await vi.advanceTimersByTimeAsync(1);
      expect(aborts).toEqual([true]);
      expect(fallbacks).toHaveLength(1);
      expect(systemPlayed).toEqual(["One.", "Two."]);
      expect(queue.speaking).toBe(false);

      // Next phrase tries neural again and succeeds immediately.
      stall = false;
      queue.speak(["Next."]);
      await vi.advanceTimersByTimeAsync(0);
      expect(neuralPrepared).toEqual(["One.", "Next."]);
      expect(neuralPlayed).toEqual(["Next."]);
      expect(queue.speaking).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits for a voice that is still loading instead of falling back after the first-audio limit", async () => {
    vi.useFakeTimers();
    try {
      const neural: SpeechEngine = {
        prepare: (text) => new Promise<() => PlayHandle>((resolve) => {
          setTimeout(() => resolve(() => {
            neuralPlayed.push(text);
            return { done: Promise.resolve(), stop: () => undefined };
          }), 8000);
        }),
      };
      const neuralPlayed: string[] = [];
      const system = fakeEngine("system");
      const { queue, fallbacks } = queueWith(neural, system.engine);

      queue.speak(["One."]);
      await vi.advanceTimersByTimeAsync(8000);
      expect(fallbacks).toHaveLength(0);
      expect(neuralPlayed).toEqual(["One."]);
      expect(queue.speaking).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves a fast neural voice unaffected and does not bound later pieces", async () => {
    vi.useFakeTimers();
    try {
      const neuralPlayed: string[] = [];
      const finishPiece = new Map<string, () => void>();
      let releaseSecond: ((play: () => PlayHandle) => void) | undefined;
      const neural: SpeechEngine = {
        prepare: (text) => {
          const makePlay = () => (): PlayHandle => {
            neuralPlayed.push(text);
            const done = new Promise<void>((resolve) => {
              finishPiece.set(text, resolve);
            });
            return { done, stop: () => finishPiece.get(text)?.() };
          };
          if (text === "Second.") {
            return new Promise<() => PlayHandle>((resolve) => {
              releaseSecond = (play) => resolve(play);
            });
          }
          return new Promise<() => PlayHandle>((resolve) => {
            setTimeout(() => resolve(makePlay()), 100);
          });
        },
      };
      const system = fakeEngine("system");
      const { queue, fallbacks } = queueWith(neural, system.engine, FIRST_AUDIO_TIMEOUT_MS);

      queue.speak(["First.", "Second."]);
      await vi.advanceTimersByTimeAsync(100);
      expect(neuralPlayed).toEqual(["First."]);
      expect(system.played).toEqual([]);

      // Longer than the first-audio timeout passes while waiting on the first piece's playback and second piece's prep.
      await vi.advanceTimersByTimeAsync(4000);
      finishPiece.get("First.")?.();
      await vi.advanceTimersByTimeAsync(4000);
      expect(fallbacks).toHaveLength(0);
      expect(system.played).toEqual([]);

      releaseSecond?.(() => {
        neuralPlayed.push("Second.");
        return { done: Promise.resolve(), stop: () => undefined };
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(neuralPlayed).toEqual(["First.", "Second."]);
      expect(queue.speaking).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
