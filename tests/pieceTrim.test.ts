import { describe, expect, it } from "vitest";
import { pauseAfter, trimPiece } from "../app/renderer/src/race/pieceTrim";

const RATE = 44100;
const at = (seconds: number) => Math.round(seconds * RATE);

/** A tone between two silences, over the faint low rumble Supertonic leaves everywhere. */
function piece(leadS: number, voiceS: number, tailS: number, rumble = 0.0025): Float32Array {
  const samples = Float32Array.from({ length: at(leadS + voiceS + tailS) }, (_, i) => rumble * Math.sin((2 * Math.PI * 60 * i) / RATE));
  for (let i = at(leadS); i < at(leadS + voiceS); i++) samples[i]! += 0.1 * Math.sin((2 * Math.PI * 400 * i) / RATE);
  return samples;
}
const loud = (value: number) => Math.abs(value) > 0.02;
const firstSound = (samples: Float32Array) => samples.findIndex(loud) / RATE;
const lastSound = (samples: Float32Array) => (samples.findLastIndex(loud) + 1) / RATE;

describe("trimming a piece of speech", () => {
  it("starts right before the voice and leaves the pause asked, less the lead of the next piece", () => {
    const out = trimPiece(piece(0.5, 0.6, 0.7), RATE, 350);
    expect(firstSound(out)).toBeCloseTo(0.04, 2);
    expect(lastSound(out) - firstSound(out)).toBeCloseTo(0.6, 2);
    expect(out.length / RATE - lastSound(out)).toBeCloseTo(0.31, 1);
  });

  it("keeps a quiet consonant before the voice", () => {
    const samples = piece(0.5, 0.6, 0.7);
    // A soft "f" for 60 ms before the vowel, no louder than the rumble.
    for (let i = at(0.44); i < at(0.5); i++) samples[i]! += 0.0025 * (i % 2 ? 1 : -1);
    expect(firstSound(trimPiece(samples, RATE, 150))).toBeCloseTo(0.1, 2);
  });

  it("starts and stops without a click", () => {
    const out = trimPiece(piece(0.5, 0.6, 0.7), RATE, 350);
    expect(Math.abs(out[0]!)).toBe(0);
    expect(Math.abs(out.at(-1)!)).toBe(0);
  });

  it("adds the missing pause to a piece that ends too soon, and leaves its voice whole", () => {
    const samples = piece(0, 0.4, 0);
    const out = trimPiece(samples, RATE, 350);
    expect(out.length / RATE).toBeCloseTo(0.71, 2);
    expect(out.subarray(0, samples.length)).toEqual(samples);
  });

  it("finds the voice at the rate of any model", () => {
    const samples = Float32Array.from(piece(0.5, 0.6, 0.7)).filter((_, i) => i % 2 === 0);
    expect(trimPiece(samples, RATE / 2, 350).length / (RATE / 2)).toBeCloseTo(0.95, 1);
  });

  it("leaves a silent piece and an empty one alone", () => {
    const silent = new Float32Array(RATE);
    expect(trimPiece(silent, RATE, 350)).toBe(silent);
    expect(trimPiece(new Float32Array(), RATE, 350)).toHaveLength(0);
  });
});

describe("the pause after a piece", () => {
  it("grows from a comma to a colon to the end of a sentence", () => {
    expect(["Go now,", "Oui :", "Attends ;", "Go now.", "Vas-y !", "« Vas-y. »", "No mark"].map(pauseAfter)).toEqual([150, 250, 250, 350, 350, 350, 350]);
  });
});
