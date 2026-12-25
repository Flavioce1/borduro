/**
 * The configurations the voice evaluation compares: how the recording is prepared, then how whisper-cli is called.
 * `base` is the app as it is; every other entry changes one thing, or combines things already measured one by one.
 */
import type { Language } from "../../app/shared/i18n";

export interface Front {
  /** `app`: encodeWav16k as the app has it. `linear`: linear interpolation without a filter. `sinc`: low-pass first. */
  resampler?: "app" | "linear" | "sinc";
  /** Milliseconds the recorder goes on listening after the key. */
  tailMs?: number;
  /** Silence added before and after, in milliseconds. */
  padStartMs?: number;
  padEndMs?: number;
  /** High-pass filter, Hz. */
  highpass?: number;
  /** Level the loudest 20 ms are brought to, dBFS (never more than 30 dB of gain). */
  normalizeDb?: number;
  /** A sentence of PRIMES heard before the question, whose words are then taken out of the transcript. */
  prime?: keyof typeof PRIMES;
}

/**
 * Sentences spoken before the rider's question, so that the recogniser already knows the language, the subject and
 * how numbers are written. Written by `prime.ts` in <data>/primes/<name>-<lang>.wav.
 */
export const PRIMES = {
  bike: { en: "I am on my bike, tell me coach.", fr: "Je suis sur mon vélo, dis-moi coach." },
  open: { en: "Coach, I am on my bike, and I would like to know,", fr: "Coach, je suis sur mon vélo, et je voudrais savoir," },
  numbers: { en: "Attack now, or hold three hundred and twenty watts for two minutes.", fr: "Attaquer maintenant, ou tenir trois cent vingt watts pendant deux minutes." },
} satisfies Record<string, Record<Language, string>>;

export interface Config {
  /** whisper.cpp by default; the others run in sherpa-onnx, the runtime the app already ships for its voice. */
  engine?: "whisper" | "parakeet" | "canary";
  model?: string;
  front?: Front;
  /** Arguments added after the app's own (whisper only). */
  args?: (lang: Language, dataDir: string) => string[];
}

const small: Pick<Config, "model"> = { model: "ggml-small-q5_1.bin" };
const parakeet: Config = { engine: "parakeet", model: "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8" };
const ultra: Config = { engine: "parakeet", model: "sherpa-onnx-nemo-parakeet-tdt-0.6b-ultra-int8" };

/** A few questions as the rider might ask them, with the words and the units whisper gets wrong. */
const PROMPT: Record<Language, string> = {
  en: "Can I hold 350 watts for 2 minutes? Should I attack now or stay in the peloton? 5 km to go. Zone 2, threshold, FTP, W prime.",
  fr: "Je peux tenir 350 watts pendant 2 minutes ? J'attaque maintenant ou je reste dans le peloton ? Il reste 5 km. Zone 2, seuil, FTP, W prime.",
};
/** The same words without a sentence to copy. */
const GLOSSARY: Record<Language, string> = {
  en: "Cycling race: watts, km, minutes, attack, sprint, peloton, bridge, climb, zone 2, threshold, FTP.",
  fr: "Course cycliste : watts, km, minutes, attaquer, sprint, peloton, bosse, zone 2, seuil, FTP.",
};

export const CONFIGS: Record<string, Config> = {
  base: {},
  // How the recording is prepared.
  bike: { front: { prime: "bike" } },
  numbers: { front: { prime: "numbers" } },
  sinc: { front: { resampler: "sinc" } },
  tail: { front: { tailMs: 150 } },
  pad: { front: { padStartMs: 300, padEndMs: 500 } },
  highpass: { front: { highpass: 100 } },
  level: { front: { normalizeDb: -12 } },
  // How whisper-cli is called.
  prompt: { args: (lang) => ["--prompt", PROMPT[lang]] },
  glossary: { args: (lang) => ["--prompt", GLOSSARY[lang]] },
  sns: { args: () => ["-sns"] },
  greedy: { args: () => ["-bs", "1", "-bo", "1"] },
  beam10: { args: () => ["-bs", "10"] },
  nofallback: { args: () => ["-nf"] },
  ac768: { args: () => ["-ac", "768"] },
  vad: { args: (_, data) => ["--vad", "-vm", `${data}/vad/ggml-silero-v6.2.0.bin`, "-vp", "200"] },
  // Other models.
  tiny: { model: "ggml-tiny.bin" },
  "base-f16": { model: "ggml-base.bin" },
  "base-q8": { model: "ggml-base-q8_0.bin" },
  small,
  "small-q8": { model: "ggml-small-q8_0.bin" },
  "small-ac768": { ...small, args: () => ["-ac", "768"] },
  turbo: { model: "ggml-large-v3-turbo-q5_0.bin" },
  parakeet,
  "parakeet-bike": { ...parakeet, front: { prime: "bike" } },
  "parakeet-open": { ...parakeet, front: { prime: "open" } },
  "parakeet-numbers": { ...parakeet, front: { prime: "numbers" } },
  ultra,
  "ultra-bike": { ...ultra, front: { prime: "bike" } },
  "ultra-open": { ...ultra, front: { prime: "open" } },
  "ultra-numbers": { ...ultra, front: { prime: "numbers" } },
  "ultra-sinc": { ...ultra, front: { resampler: "sinc" } },
  "ultra-level": { ...ultra, front: { normalizeDb: -12 } },
  "ultra-int4": { engine: "parakeet", model: "parakeet-ultra-int4" },
  "ultra-bike-sinc": { ...ultra, front: { prime: "bike", resampler: "sinc" } },
  "ultra-bike-tail": { ...ultra, front: { prime: "bike", tailMs: 150 } },
  "ultra-bike-level": { ...ultra, front: { prime: "bike", normalizeDb: -12 } },
  "ultra-int4-bike": { engine: "parakeet", model: "parakeet-ultra-int4", front: { prime: "bike" } },
  canary: { engine: "canary", model: "sherpa-onnx-nemo-canary-180m-flash-en-es-de-fr-int8" },
};
