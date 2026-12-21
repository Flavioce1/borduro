/** Local natural voices. Settings store the catalog id, never a runtime speaker index. */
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

export const NEURAL_MODELS = {
  supertonic: NEURAL_MODEL,
  "pocket-fr": {
    id: "pocket-fr-84541283",
    baseUrl: "https://huggingface.co/Vincweb/pocket-tts-french-onnx/resolve/84541283b060685dbc7f9f9d8066f4b00235820c/",
    files: [
      { name: "flow_lm_flow_int8.onnx", size: 9_966_003, sha256: "edee960ed0d3783bc31c9d3ae182884562193d78bbc3ab28fefa23bd2949e0e4" },
      { name: "flow_lm_main_int8.onnx", size: 76_063_417, sha256: "fbdafb5f3f004565114aca628ebf96c4c5c6e861d953f293351c2c585fbc211f" },
      { name: "mimi_decoder_int8.onnx", size: 22_688_110, sha256: "b7fd081d6ee991521553a32ffc19981bc40a68042c3219cd1b6845c983c84e21" },
      { name: "manifest.json", size: 5_318, sha256: "feeefe94c2accd81f4f4d87901dc0fe2d318bab5c073ff4fd38bed1b6aa584d8" },
      { name: "tokenizer.json", size: 246_403, sha256: "6211acffe9cb95172f71f0051f18e26ea305b2b32ea00b331ee976551c70887f" },
      { name: "text_embeddings.f16", size: 8_194_048, sha256: "00cbfe5ea0e0a93689e07917750cc99193af02800e35190333dbbcef50a6d2af" },
      { name: "voices/estelle.f16", size: 3_784_704, sha256: "24b8fed0f9b0b959960c05008b77c1df7d436bd269121dc235b1cc8bd48b26f1" },
    ],
  },
  "pocket-en": {
    id: "pocket-en-c7cd567b",
    baseUrl: "https://huggingface.co/Vincweb/pocket-tts-english-onnx/resolve/c7cd567b25ddd2b7c1646256e9eb3ab50a342a27/",
    files: [
      { name: "flow_lm_flow_int8.onnx", size: 9_966_003, sha256: "146edf833ee6838b0da35f0ae5d330fd6c4321f97749ede0a036a8620cc87fc4" },
      { name: "flow_lm_main_int8.onnx", size: 76_063_417, sha256: "0c6f17cdd3ededd83ff9d989599a2dfde3f16f779f456e6ca9630186d28a3731" },
      { name: "mimi_decoder_int8.onnx", size: 22_688_110, sha256: "016a9644e17749a7bb74e293d4aa8333f08efd3a4225ab4db194fd5f9c4ba8c8" },
      { name: "manifest.json", size: 5_096, sha256: "9cf498079e8f45a54792737eb09af89a9346a3db238c05d1b2ae1281a74b8e16" },
      { name: "tokenizer.json", size: 245_020, sha256: "f498428e1eafee50492f7be13dc9bfafcfc12e508cd0eb1b01c92ecd5d8c6687" },
      { name: "text_embeddings.f16", size: 8_194_048, sha256: "1c2d5991bb3a7d029e025dfce0801c95bb25a5c9a8a2f4c7bbc1afa6c85c852d" },
      { name: "voices/alba.f16", size: 3_096_576, sha256: "85d8fac411bcff6194acfe502f116da4c42e004b75e8ca923db5157e5feb6737" },
    ],
  },
} satisfies Record<string, NeuralModelSpec>;

export type ModelKey = keyof typeof NEURAL_MODELS;
export type VoiceEngine = "supertonic" | "pocket";

/** Download size in megabytes, as shown to the rider. */
export const modelMB = (key: ModelKey) => Math.round(NEURAL_MODELS[key].files.reduce((sum, file) => sum + file.size, 0) / 1e6);

/**
 * How the model is run. Five flow-matching steps: four lose a little clarity in French, eight double the time
 * for no audible gain. Two threads: more do not make it faster on a laptop CPU.
 */
export const NEURAL_SYNTHESIS = { numSteps: 5, numThreads: 2, speed: 1.05 } as const;

/** Prefix of a neural voice in Settings.voiceName; any other non-empty value names a system voice. */
export const NEURAL_PREFIX = "neural:";

export type NeuralVoice = {
  id: string;
  languages: readonly Language[];
} & (
  | { engine: "supertonic"; model: "supertonic"; style: string; sid: number; gender: "female" | "male"; number: number }
  | { engine: "pocket"; model: "pocket-fr" | "pocket-en"; stateFile: string; name: string }
);

export const NEURAL_VOICES: readonly NeuralVoice[] = [
  ...["F1", "F2", "F3", "F4", "F5", "M1", "M2", "M3", "M4", "M5"].map((style, sid): NeuralVoice => ({
    id: NEURAL_PREFIX + style, engine: "supertonic", languages: ["en", "fr"], model: "supertonic",
    style, sid, gender: style.startsWith("F") ? "female" : "male", number: Number(style.slice(1)),
  })),
  { id: "neural:pocket-estelle", engine: "pocket", languages: ["fr"], model: "pocket-fr", stateFile: "voices/estelle.f16", name: "Estelle" },
  { id: "neural:pocket-alba", engine: "pocket", languages: ["en"], model: "pocket-en", stateFile: "voices/alba.f16", name: "Alba" },
];

/** The voice the coach uses by default in each language (chosen by an intelligibility test, see docs/AI-DESIGN.md). */
export const DEFAULT_NEURAL_VOICE: Record<Language, string> = { en: "neural:M4", fr: "neural:M2" };

export const isNeuralVoiceId = (value: string) => value.startsWith(NEURAL_PREFIX);

export const neuralVoice = (id: string): NeuralVoice | undefined => NEURAL_VOICES.find((voice) => voice.id === id);

/** Switching language leaves the saved choice intact for the rider's return. */
export function voiceForLanguage(id: string, language: Language): string {
  const voice = neuralVoice(id);
  return voice && !voice.languages.includes(language) ? "" : id;
}

/** Neural voices in the order the picker lists them: the language's default first. */
export function neuralVoicesFor(language: Language): NeuralVoice[] {
  const first = DEFAULT_NEURAL_VOICE[language];
  return NEURAL_VOICES.filter((voice) => voice.languages.includes(language)).sort((a, b) => Number(b.id === first) - Number(a.id === first));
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

export type ModelStatus = Pick<NeuralVoiceStatus, "model" | "percent" | "downloadError">;
export type EngineStatus = Pick<NeuralVoiceStatus, "engine" | "engineError">;

export interface VoiceStatus {
  models: Record<ModelKey, ModelStatus>;
  engines: Record<VoiceEngine, EngineStatus>;
}

export function statusFor(status: VoiceStatus | undefined, id: string): NeuralVoiceStatus | undefined {
  const voice = neuralVoice(id) ?? neuralVoice(DEFAULT_NEURAL_VOICE.en)!;
  return status && { ...status.models[voice.model], ...status.engines[voice.engine] };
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
    (settings.voiceName === "" || neuralVoice(settings.voiceName)?.engine === "supertonic") &&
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
  | { ok: true; streamed: true }
  | { ok: true; samples: Float32Array; sampleRate: number; ms: number }
  | { ok: false; error: string };
