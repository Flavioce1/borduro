/** The question set the voice evaluation reads: what the rider says and what the coach must understand. */
import fs from "node:fs";
import type { Intent, ParsedQuestion } from "../../src/coach/questions";

export interface Question {
  id: string;
  lang: "en" | "fr";
  /** The question as typed. */
  text: string;
  /** The words to pronounce, without digits or abbreviations. */
  said: string;
  expect: Partial<ParsedQuestion> & { intent: Intent };
  /** Other intents that answer the question just as well. */
  alsoOk?: Intent[];
  tags: string[];
}

/** Reads src/coach/questionExamples.json, or scripts/question-eval/heldout.json: `said` is left out there when it is the text. */
export const loadQuestions = (file: string): Question[] =>
  (JSON.parse(fs.readFileSync(file, "utf8")) as (Omit<Question, "said"> & { said?: string })[]).map((q) => ({ ...q, said: q.said ?? q.text }));

/** One recording: a question (or none, for noise alone) under one sound condition. */
export interface Clip {
  /** `<question id>.<condition>`. */
  key: string;
  id: string;
  lang: "en" | "fr";
  condition: string;
  voice: string;
  /** Samples at 48 kHz from the start of the file to the first and last spoken sound (absent for noise alone). */
  speechStart?: number;
  speechEnd?: number;
  /** When the rider presses the key to stop, in samples from the start of the file. */
  stopAt: number;
}

export const CLIP_RATE = 48_000;
/** The WAV of a clip: `mic` is what the microphone hears, `captured` what the app's recorder got from Chromium. */
export const clipFile = (dataDir: string, set: string, stage: "mic" | "captured", clip: Pick<Clip, "key">) => `${dataDir}/clips/${set}/${stage}/${clip.key}.wav`;
export const manifestFile = (dataDir: string, set: string, stage: "mic" | "captured") => `${dataDir}/clips/${set}/${stage}.jsonl`;

export const readJsonl = <T>(file: string): T[] =>
  fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as T);
export const writeJsonl = (file: string, rows: readonly unknown[]) => fs.writeFileSync(file, rows.map((r) => `${JSON.stringify(r)}\n`).join(""));
