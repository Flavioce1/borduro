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
