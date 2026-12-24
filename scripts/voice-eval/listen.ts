/** What the rider hears of a line, on a clock, and what Whisper understands of it. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { NeuralVoiceService } from "../../app/main/neuralVoice";
import { pauseAfter, trimPiece } from "../../app/renderer/src/race/pieceTrim";
import { pocketTrim } from "../../app/renderer/src/race/pocketTrim";
import type { Language } from "../../src/coach/language";
import { integerWords, spellNumbers } from "../../src/coach/numberWords";
import { spokenPieces } from "../../src/coach/speechChunks";
import { unitsInWords } from "../../src/coach/spoken";

export interface Heard {
  pieces: string[];
  /** Synthesis time of each piece. */
  synthMs: number[];
  /** From the request to the first sound of a word. */
  firstWordMs: number;
  /** Silence heard between two pieces, from the last sound of one to the first sound of the next. */
  gapsMs: number[];
  /** From the request to the last sound. */
  totalMs: number;
  samples: Float32Array;
  sampleRate: number;
}

/** 10 ms windows quieter than this are silence. */
const SILENCE_DB = -45;

/** First and last sound of a piece, in samples; undefined when there is none. */
function soundBounds(samples: Float32Array, sampleRate: number): [number, number] | undefined {
  const window = Math.round(sampleRate / 100);
  const floor = 10 ** (SILENCE_DB / 10) * window;
  let first: number | undefined;
  let last = 0;
  for (let i = 0; i < samples.length; i += window) {
    let energy = 0;
    for (let j = i; j < Math.min(i + window, samples.length); j++) energy += samples[j]! ** 2;
    if (energy <= floor) continue;
    first ??= i;
    last = Math.min(i + window, samples.length);
  }
  return first === undefined ? undefined : [first, last];
}

/**
 * Synthesizes a line as the app does and lays the playback out on a clock, without waiting for it: a piece starts when
 * the one before it ends, or once it is ready, and the next one is prepared from then on, when the voice is free.
 */
export async function playLine(service: NeuralVoiceService, voice: string, language: Language, text: string): Promise<Heard> {
  const pieces = spokenPieces(text, language);
  const parts: { startMs: number; samples: Float32Array; bounds: [number, number] }[] = [];
  const synthMs: number[] = [];
  let sampleRate = 24000;
  let freeMs = 0;
  let playEndMs = 0;
  for (const piece of pieces) {
    const audio = await synthesize(service, voice, language, piece);
    synthMs.push(audio.doneMs);
    sampleRate = audio.sampleRate;
    const startMs = Math.max(freeMs + audio.readyMs, playEndMs);
    playEndMs = startMs + (audio.samples.length / sampleRate) * 1000;
    freeMs = Math.max(startMs, freeMs + audio.doneMs);
    parts.push({ startMs, samples: audio.samples, bounds: soundBounds(audio.samples, sampleRate) ?? [0, audio.samples.length] });
  }
  const at = (part: (typeof parts)[number], edge: 0 | 1) => part.startMs + (part.bounds[edge] / sampleRate) * 1000;
  const samples = new Float32Array(Math.ceil((playEndMs / 1000) * sampleRate) + 1);
  for (const part of parts) samples.set(part.samples, Math.round((part.startMs / 1000) * sampleRate));
  return {
    pieces,
    synthMs,
    firstWordMs: at(parts[0]!, 0),
    gapsMs: parts.slice(1).map((part, i) => at(part, 0) - at(parts[i]!, 1)),
    totalMs: at(parts.at(-1)!, 1),
    samples,
    sampleRate,
  };
}

/** One piece as the player gets it: when it can start playing, and when the voice is free again. */
async function synthesize(service: NeuralVoiceService, voice: string, language: Language, text: string) {
  const started = performance.now();
  const trim = pocketTrim();
  const chunks: Float32Array[] = [];
  let readyMs: number | undefined;
  const result = await service.synthesize({ text, language, voice }, (chunk) => {
    const samples = trim(chunk);
    if (!samples) return;
    readyMs ??= performance.now() - started;
    chunks.push(samples);
  });
  const doneMs = performance.now() - started;
  if (!result.ok) throw new Error(`${text}: ${result.error}`);
  if (!("streamed" in result)) {
    return { samples: trimPiece(result.samples, result.sampleRate, pauseAfter(text)), sampleRate: result.sampleRate, readyMs: doneMs, doneMs };
  }
  const samples = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    samples.set(chunk, offset);
    offset += chunk.length;
  }
  return { samples, sampleRate: 24000, readyMs: readyMs ?? doneMs, doneMs };
}

export function writeWav(file: string, samples: Float32Array, sampleRate: number): void {
  const out = Buffer.alloc(44 + samples.length * 2);
  out.write("RIFF", 0);
  out.writeUInt32LE(36 + samples.length * 2, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(sampleRate, 24);
  out.writeUInt32LE(sampleRate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((value, i) => out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), 44 + i * 2));
  fs.writeFileSync(file, out);
}

/** Whisper reads 16 kHz. Averaging the samples of each step is enough of a low-pass filter for speech recognition. */
export function to16k(samples: Float32Array, sampleRate: number): Float32Array {
  const step = sampleRate / 16000;
  const out = new Float32Array(Math.floor(samples.length / step));
  for (let i = 0; i < out.length; i++) {
    const from = Math.floor(i * step);
    const to = Math.max(from + 1, Math.floor((i + 1) * step));
    let sum = 0;
    for (let j = from; j < to; j++) sum += samples[j] ?? 0;
    out[i] = sum / (to - from);
  }
  return out;
}

/** Transcribes 16 kHz WAV files of one language in one run, so the model is loaded once. */
export function transcribe(cli: string, model: string, language: Language, files: string[]): string[] {
  if (!files.length) return [];
  const run = spawnSync(cli, ["-m", model, "-l", language, "-t", "4", "-ac", "768", "-nt", "-np", "-otxt", ...files], { encoding: "utf8", maxBuffer: 1 << 26 });
  if (run.status !== 0) throw new Error(run.stderr);
  return files.map((file) => {
    const text = fs.readFileSync(`${file}.txt`, "utf8");
    fs.unlinkSync(`${file}.txt`);
    return text.replace(/\s+/g, " ").trim();
  });
}

export const bundledWhisper = path.resolve(import.meta.dirname, "../../resources/whisper", `${process.platform}-${process.arch}`, process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli");

/**
 * Words to compare: units and numbers in full whatever the transcription wrote ("340 W", "340 watts"), no
 * punctuation, and no final s, which is silent in French and never changes a number.
 */
export function wordsOf(text: string, language: Language): string[] {
  const spelled = spellNumbers(unitsInWords(text.replace(/(\d)\s?h\s?(\d)/g, "$1 h $2"), language), language)
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/’/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, " ")
    // "two minutes thirty" and "two minutes thirty seconds" are both right.
    .replace(/(minutes? \p{L}+) seconde?s?(?!\p{L})/gu, "$1")
    .trim();
  return spelled ? spelled.split(" ").map((word) => (word.length > 3 ? word.replace(/s$/, "") : word)) : [];
}

export interface WordErrors {
  errors: number;
  words: number;
  numbers: number;
  numbersHeard: number;
}

const NUMBER_WORDS: Record<Language, Set<string>> = {
  en: new Set([...Array.from({ length: 100 }, (_, n) => wordsOf(integerWords(n, "en"), "en")).flat(), "hundred", "thousand", "point"]),
  fr: new Set([...Array.from({ length: 100 }, (_, n) => wordsOf(integerWords(n, "fr"), "fr")).flat().filter((w) => w !== "et"), "cent", "mille", "virgule"]),
};

/** Runs of number words ("three hundred forty"), each to be found whole in what was heard. */
function numbersIn(words: string[], language: Language): string[] {
  const numbers: string[] = [];
  let run: string[] = [];
  words.forEach((word, i) => {
    const joins = word === "et" && run.length > 0 && NUMBER_WORDS.fr.has(words[i + 1] ?? "");
    if (NUMBER_WORDS[language].has(word) || joins) run.push(word);
    else if (run.length) {
      numbers.push(run.join(" "));
      run = [];
    }
  });
  if (run.length) numbers.push(run.join(" "));
  return numbers;
}

/** Word errors (substitutions, insertions, deletions) of what was heard against the words that should be. */
export function wordErrors(expected: string, heard: string, language: Language): WordErrors {
  const a = wordsOf(expected, language);
  const b = wordsOf(heard, language);
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  const wanted = numbersIn(a, language);
  const found = numbersIn(b, language);
  let from = 0;
  let numbersHeard = 0;
  for (const number of wanted) {
    const at = found.indexOf(number, from);
    if (at < 0) continue;
    numbersHeard++;
    from = at + 1;
  }
  return { errors: row[b.length]!, words: a.length, numbers: wanted.length, numbersHeard };
}
