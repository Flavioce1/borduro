/**
 * The neural voice: a local text-to-speech model (Supertonic 3, run by sherpa-onnx) that speaks English and
 * French without the network. The model is downloaded once into the user's data folder, never shipped in the
 * repository; the system voices remain the fallback. See docs/AI-DESIGN.md, "Written for the ear".
 */
import type { Language } from "./i18n";
import type { Settings } from "./settings";

export interface NeuralModelFile {
  name: string;
  /** Full URL for this file; overrides `baseUrl + name`. */
  url?: string;
  /** Size in bytes. */
  size: number;
  /** SHA-256 of the file, checked after the download. */
  sha256: string;
}

export interface NeuralModelSpec {
  /** Folder name under userData/voices, and the key of the installed marker. */
  id: string;
  /** Files are fetched from `file.url` or `baseUrl + name`: pinned revisions, so a file can never change under us. */
  baseUrl: string;
  files: NeuralModelFile[];
}

/**
 * Supertonic 3 (Supertone Inc.), int8 export for sherpa-onnx with the official full-precision fp32 vocoder
 * (the int8 one sounds more metallic). Code MIT, model weights under the OpenRAIL-M license (see
 * THIRD_PARTY_NOTICES.md). One model reads both languages: it reads characters, so it needs no phonemizer,
 * and with it no GPL-licensed espeak-ng.
 */
export const NEURAL_MODEL: NeuralModelSpec = {
  id: "supertonic-3-int8-vocoder-fp32",
  baseUrl: "https://huggingface.co/csukuangfj2/sherpa-onnx-supertonic-3-tts-int8-2026-05-11/resolve/cca5a0e6c96e1d2c720986bf7e75fcc81dee3ae4/",
  files: [
    { name: "duration_predictor.int8.onnx", size: 3_700_147, sha256: "c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db" },
    { name: "text_encoder.int8.onnx", size: 36_416_150, sha256: "c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff" },
    { name: "vector_estimator.int8.onnx", size: 78_400_833, sha256: "20cd86fa5c6effedfda0e7cffe5b0569ca401c440a0c3a1d72bf39286c0db3fd" },
    {
      name: "vocoder.onnx",
      url: "https://huggingface.co/Supertone/supertonic-3/resolve/3cadd1ee6394adea1bd021217a0e650ede09a323/onnx/vocoder.onnx",
      size: 101_424_195,
      sha256: "085de76dd8e8d5836d6ca66826601f615939218f90e519f70ee8a36ed2a4c4ba",
    },
    { name: "tts.json", size: 8_253, sha256: "42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09" },
    { name: "unicode_indexer.bin", size: 262_144, sha256: "8402ca48e5189a8950138580b0fff64db6f072f24ac07cd54ba8b2fbb9883b30" },
    { name: "voice.bin", size: 517_168, sha256: "67d5209b0ee8ce6c74105ffbe12fe6a7628aea3b4ba2fcb308a4a67938a93ce8" },
  ],
};

/** Download size in megabytes, as shown to the rider. */
export const NEURAL_MODEL_MB = Math.round(NEURAL_MODEL.files.reduce((sum, file) => sum + file.size, 0) / 1e6);

/**
 * How the model is run. Five flow-matching steps: four lose a little clarity in French, eight double the time
 * for no audible gain. Two threads: more do not make it faster on a laptop CPU.
 */
export const NEURAL_SYNTHESIS = { numSteps: 5, numThreads: 2, speed: 1.05 } as const;

/** Prefix of a neural voice in Settings.voiceName; any other non-empty value names a system voice. */
export const NEURAL_PREFIX = "neural:";

export interface NeuralVoice {
  /** Settings value: "neural:M3". */
  id: string;
  /** The model's name for the voice style. */
  style: string;
  /** Speaker index in the model's voice table (the styles sorted by name: F1-F5, then M1-M5). */
  sid: number;
  gender: "female" | "male";
  /** Number within its gender, for the label. */
  number: number;
}

export const NEURAL_VOICES: readonly NeuralVoice[] = (["F1", "F2", "F3", "F4", "F5", "M1", "M2", "M3", "M4", "M5"] as const).map((style, sid) => ({
  id: `${NEURAL_PREFIX}${style}`,
  style,
  sid,
  gender: style.startsWith("F") ? "female" : "male",
  number: Number(style.slice(1)),
}));

/** The voice the coach uses by default in each language (chosen by an intelligibility test, see docs/AI-DESIGN.md). */
export const DEFAULT_NEURAL_VOICE: Record<Language, string> = { en: "neural:M4", fr: "neural:M2" };

export const isNeuralVoiceId = (value: string) => value.startsWith(NEURAL_PREFIX);

export const neuralVoice = (id: string): NeuralVoice | undefined => NEURAL_VOICES.find((voice) => voice.id === id);

/** Neural voices in the order the picker lists them: the language's default first. */
export function neuralVoicesFor(language: Language): NeuralVoice[] {
  const first = DEFAULT_NEURAL_VOICE[language];
  return [...NEURAL_VOICES].sort((a, b) => Number(b.id === first) - Number(a.id === first));
}

/** What the main process knows of the neural voice, sent to every window when it changes. */
export interface NeuralVoiceStatus {
  /** The model files: not there yet, being downloaded, ready, or the last download failed. */
  model: "missing" | "downloading" | "ready" | "failed";
  /** Download progress, 0-100, while downloading. */
  percent?: number;
  /** Why the last download failed. */
  downloadError?: string;
  /**
   * The synthesis engine: "unavailable" when this system has no runtime for it (the system voice speaks),
   * "failed" after it could not start or crashed, "ready" once it has spoken, "idle" before its first use.
   */
  engine: "unavailable" | "idle" | "starting" | "ready" | "failed";
  engineError?: string;
}

/** True when a sentence can be given to the neural voice now. */
export const neuralUsable = (status: NeuralVoiceStatus | undefined): boolean =>
  status !== undefined && status.model === "ready" && status.engine !== "unavailable" && status.engine !== "failed";

/** True when the neural voice should download at launch: the rider would use it, the model is missing, and the runtime works. */
export function shouldAutoDownloadNeuralVoice(
  settings: Pick<Settings, "voiceEnabled" | "voiceName">,
  status: Pick<NeuralVoiceStatus, "model" | "engine">,
): boolean {
  return (
    settings.voiceEnabled &&
    (settings.voiceName === "" || isNeuralVoiceId(settings.voiceName)) &&
    status.model === "missing" &&
    status.engine !== "unavailable"
  );
}

export interface NeuralSynthesisRequest {
  text: string;
  language: Language;
  /** A neural voice id ("neural:M3"). */
  voice: string;
}

export type NeuralSynthesisResult =
  | { ok: true; samples: Float32Array; sampleRate: number; ms: number }
  | { ok: false; error: string };
