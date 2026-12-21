import { pocketTrim } from "./pocketTrim";
import type { PlayHandle } from "./speechQueue";

/**
 * Plays the samples the neural voice synthesized (mono, 32-bit float) through the Web Audio API,
 * in the window, like the interface sounds.
 */

let context: AudioContext | undefined;

function audioContext(): AudioContext {
  context ??= new AudioContext({ latencyHint: "interactive" });
  if (context.state === "suspended") void context.resume().catch(() => undefined);
  return context;
}

/** Fade in and out over a few milliseconds, so a piece never starts or stops with a click. */
const FADE_S = 0.004;

export function playPcm(samples: Float32Array, sampleRate: number): PlayHandle {
  const ctx = audioContext();
  const buffer = ctx.createBuffer(1, samples.length, sampleRate);
  buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const gain = ctx.createGain();
  const start = ctx.currentTime + 0.01;
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(1, start + FADE_S);
  source.connect(gain).connect(ctx.destination);
  let settle: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    settle = resolve;
  });
  // A suspended audio output never reports the end: give up after the piece's length, so the coach is never
  // stuck "speaking" (which would hold every alert back).
  const watchdog = setTimeout(() => settle(), (samples.length / sampleRate) * 1000 + 2000);
  source.onended = () => {
    clearTimeout(watchdog);
    source.disconnect();
    gain.disconnect();
    settle();
  };
  source.start(start);
  return {
    done,
    stop: () => {
      try {
        const now = ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0, now + FADE_S);
        source.stop(now + FADE_S);
      } catch {
        settle();
      }
    },
  };
}

type StartStream = (chunk: (samples: Float32Array) => void, end: (error?: string) => void) => () => void;

/** Prebuffer 60 ms. A prepared lookahead can keep collecting audio until the preceding piece ends. */
export function preparePcmStream(start: StartStream, signal: AbortSignal, context = audioContext): Promise<() => PlayHandle> {
  const trim = pocketTrim();
  const buffered: Float32Array[] = [];
  const sources = new Set<AudioBufferSourceNode>();
  let count = 0;
  let ctx: AudioContext | undefined;
  let next = 0;
  let ended = false;
  let stopped = false;
  let failure: Error | undefined;
  let watchdog: ReturnType<typeof setTimeout>;
  let settle: (() => void) | undefined;
  let cancel = () => {};

  return new Promise((ready, reject) => {
    function drain() {
      if (!ended || sources.size || !settle) return;
      clearTimeout(watchdog);
      signal.removeEventListener("abort", stop);
      settle();
    }

    function stop() {
      if (stopped) return;
      stopped = true;
      if (!ended) cancel();
      ended = true;
      for (const source of sources) {
        source.stop();
        source.disconnect();
      }
      sources.clear();
      reject(new Error("Stopped"));
      drain();
    }

    function schedule(audio: AudioContext, samples: Float32Array) {
      const buffer = audio.createBuffer(1, samples.length, 24000);
      buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.connect(audio.destination);
      source.onended = () => {
        source.disconnect();
        sources.delete(source);
        drain();
      };
      const at = Math.max(next, audio.currentTime);
      source.start(at);
      sources.add(source);
      next = at + buffer.duration;
      clearTimeout(watchdog);
      watchdog = setTimeout(() => {
        // Either synthesis stopped sending audio, or the audio clock never reached the end of what was scheduled
        // (a context that never started running): in both cases the rider did not hear the whole piece.
        if (!ended || audio.currentTime < next - 0.05) failure ??= new Error("Stalled");
        stop();
      }, (next - audio.currentTime) * 1000 + 2000);
    }

    function play(): PlayHandle {
      if (failure) throw failure;
      ctx = context();
      next = ctx.currentTime + 0.01;
      for (const samples of buffered) schedule(ctx, samples);
      buffered.length = 0;
      const done = new Promise<void>((resolve, fail) => {
        settle = () => failure ? fail(failure) : resolve();
      });
      return { done, stop };
    }

    function end(error?: string) {
      if (ended) return;
      ended = true;
      if (error || !count) failure = new Error(error || "No speech");
      if (failure) reject(failure);
      else ready(play);
      drain();
    }

    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    cancel = start(chunk => {
      if (ended) return;
      const samples = trim(chunk);
      if (!samples) return;
      count += samples.length;
      if (ctx) schedule(ctx, samples);
      else {
        buffered.push(samples);
        if (count >= 1440) ready(play);
      }
    }, end);
  });
}
