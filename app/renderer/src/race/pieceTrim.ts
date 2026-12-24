/**
 * Cuts the silence Supertonic puts around every piece (330 to 600 ms before the voice, 350 to 820 ms after): a piece is
 * heard as soon as it is ready, and the pause after it is the one its punctuation asks for.
 *
 * The voice is looked for in the difference between one sample and the next, not in the samples: around the voice the
 * model adds a rumble below 150 Hz, as loud as a soft "f". The difference removes the rumble and keeps the high
 * frequencies weak consonants are made of. A level measured on the samples cannot tell the two apart.
 */

/** Loudness is measured on windows of 10 ms. */
const WINDOW_S = 0.01;
/** Windows whose difference (at 44.1 kHz) is louder than this hold voice. */
const VOICE_DB = -70;
/** Kept before the first voiced window: a consonant starts softer than the window that gives it away. */
const LEAD_MS = 40;
/** Never less than this after the last voiced window: the end of a vowel or of an "s" fades. */
const MIN_TAIL_MS = 120;
/** The cut edges are faded, so the rumble does not stop with a click. */
const FADE_MS = 5;

/** First and last voiced sample of a piece (end excluded), to within 10 ms; undefined when nothing is voiced. */
function voiceSpan(samples: Float32Array, sampleRate: number): { start: number; end: number } | undefined {
  const window = Math.max(1, Math.round(sampleRate * WINDOW_S));
  // The difference between two samples shrinks as the rate grows: bring it back to what it is at 44.1 kHz.
  const floor = 10 ** (VOICE_DB / 10) * (44100 / sampleRate) ** 2;
  const voiced = (from: number) => {
    const to = Math.min(from + window, samples.length);
    let energy = 0;
    for (let i = Math.max(from, 1); i < to; i++) energy += (samples[i]! - samples[i - 1]!) ** 2;
    return energy > floor * (to - from);
  };
  let start = 0;
  while (start < samples.length && !voiced(start)) start += window;
  if (start >= samples.length) return undefined;
  let last = Math.floor((samples.length - 1) / window) * window;
  while (last > start && !voiced(last)) last -= window;
  return { start, end: Math.min(last + window, samples.length) };
}

/**
 * The piece from just before its first sound to `pauseMs` after its last one, less the lead the next piece brings.
 * A piece with no voice in it is returned as it is, so the queue still sees a piece that plays and ends.
 */
export function trimPiece(samples: Float32Array, sampleRate: number, pauseMs: number): Float32Array {
  const span = voiceSpan(samples, sampleRate);
  if (!span) return samples;
  const length = (ms: number) => Math.round((sampleRate * ms) / 1000);
  const from = Math.max(0, span.start - length(LEAD_MS));
  const to = span.end + length(Math.max(MIN_TAIL_MS, pauseMs - LEAD_MS));
  const kept = samples.subarray(from, Math.min(to, samples.length));
  // A pause longer than the model's own silence ends in zeros.
  const out = new Float32Array(to - from);
  out.set(kept);
  // Only quiet samples are faded, never the voice when it touches an edge.
  const fadeIn = Math.min(length(FADE_MS), span.start - from);
  for (let i = 0; i < fadeIn; i++) out[i]! *= i / fadeIn;
  const fadeOut = Math.min(length(FADE_MS), kept.length - (span.end - from));
  for (let i = 0; i < fadeOut; i++) out[kept.length - 1 - i]! *= i / fadeOut;
  return out;
}

/** Pause after a piece, by its last mark, in milliseconds from its last sound to the first one of the next piece. */
export function pauseAfter(piece: string): number {
  const mark = /([,;:.!?…])["»”)\s]*$/u.exec(piece)?.[1];
  if (mark === ",") return 150;
  if (mark === ":" || mark === ";") return 250;
  return 350;
}
