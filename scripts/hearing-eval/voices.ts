/**
 * Synthetic voices of the voice evaluation, run with sherpa-onnx: Supertonic 3 (the app's own model) and Piper, so
 * that a result does not rest on one engine. The Piper voices are for local measurement only: several have
 * non-commercial licences, and none is shipped.
 *
 * Expected files, downloaded by hand:
 *   <data>/tts/supertonic/              the files of NEURAL_MODEL (app/shared/neuralVoice.ts)
 *   <data>/tts/piper/vits-piper-<name>/ unpacked from the "tts-models" release of github.com/k2-fsa/sherpa-onnx
 *   <data>/tts/piper-runtime/           `npm install --prefix <there> sherpa-onnx-node@1.12.20`: version 2, the app's,
 *                                       no longer turns text into the phonemes Piper needs
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { NEURAL_MODEL, NEURAL_SYNTHESIS } from "../../app/shared/neuralVoice";
import { resample, trimSilence } from "./audio";
import { CLIP_RATE } from "./questions";

export interface Voice {
  id: string;
  model: string;
  sid: number;
}

const supertonic = (...styles: string[]): Voice[] => styles.map((s) => ({ id: `supertonic-${s}`, model: "supertonic", sid: Number(s.slice(1)) - 1 + (s.startsWith("M") ? 5 : 0) }));
const piper = (name: string, ...sids: number[]): Voice[] => sids.map((sid) => ({ id: `piper-${name}-${sid}`, model: `vits-piper-${name}`, sid }));

/** The held-out questions are read by voices the tuning never heard. */
export const VOICES: Record<"dev" | "heldout", Record<"en" | "fr", { supertonic: Voice[]; piper: Voice[] }>> = {
  dev: {
    en: {
      supertonic: supertonic("F1", "F2", "F3", "M1", "M2", "M3"),
      piper: [...piper("en_US-lessac-medium", 0), ...piper("en_US-ryan-medium", 0), ...piper("en_US-l2arctic-medium", 0, 3, 7, 11, 15), ...piper("en_GB-vctk-medium", 2, 14, 33, 57, 80)],
    },
    fr: {
      supertonic: supertonic("F1", "F2", "F3", "M1", "M2", "M3"),
      piper: [...piper("fr_FR-siwis-medium", 0), ...piper("fr_FR-upmc-medium", 0), ...piper("fr_FR-tom-medium", 0)],
    },
  },
  heldout: {
    en: {
      supertonic: supertonic("F4", "F5", "M5"),
      piper: [...piper("en_US-hfc_female-medium", 0), ...piper("en_GB-alan-medium", 0), ...piper("en_US-l2arctic-medium", 1, 5, 9, 18), ...piper("en_GB-vctk-medium", 8, 21, 44, 95)],
    },
    fr: { supertonic: supertonic("F4", "F5", "M5"), piper: [...piper("fr_FR-miro-high", 0), ...piper("fr_FR-upmc-medium", 1)] },
  },
};

/** The voice of the sentences played before a question (PRIMES in configs.ts): it asks no question itself. */
export const PRIME_VOICE = supertonic("M4")[0]!;

interface Tts {
  generate(request: unknown): { samples: Float32Array; sampleRate: number };
}

const loaded = new Map<string, Tts>();

function load(dataDir: string, model: string, threads: number): Tts {
  const known = loaded.get(model);
  if (known) return known;
  const from = model === "supertonic" ? import.meta.url : path.resolve(dataDir, "tts", "piper-runtime", "package.json");
  const sherpa = createRequire(from)("sherpa-onnx-node") as { OfflineTts: new (config: unknown) => Tts };
  let config: object;
  if (model === "supertonic") {
    const file = (role: string) => path.join(dataDir, "tts", "supertonic", NEURAL_MODEL.files.find((f) => f.name.startsWith(role))!.name);
    config = {
      supertonic: {
        durationPredictor: file("duration_predictor"), textEncoder: file("text_encoder"), vectorEstimator: file("vector_estimator"),
        vocoder: file("vocoder"), ttsJson: file("tts.json"), unicodeIndexer: file("unicode_indexer"), voiceStyle: file("voice.bin"),
      },
    };
  } else {
    const dir = path.join(dataDir, "tts", "piper", model);
    const onnx = fs.readdirSync(dir).find((f) => f.endsWith(".onnx"))!;
    config = { vits: { model: path.join(dir, onnx), tokens: path.join(dir, "tokens.txt"), dataDir: path.join(dir, "espeak-ng-data") } };
  }
  const tts = new sherpa.OfflineTts({ model: { ...config, numThreads: threads, provider: "cpu", debug: 0 }, maxNumSentences: 1 });
  loaded.set(model, tts);
  return tts;
}

/** Speaks a text at 48 kHz, without the silence around it. */
export function speak(dataDir: string, voice: Voice, lang: "en" | "fr", text: string, speed: number, threads = 3): Float32Array {
  const tts = load(dataDir, voice.model, threads);
  const audio =
    voice.model === "supertonic"
      ? tts.generate({ text, enableExternalBuffer: false, generationConfig: { sid: voice.sid, speed, numSteps: NEURAL_SYNTHESIS.numSteps, extra: { lang } } })
      : tts.generate({ text, enableExternalBuffer: false, sid: voice.sid, speed });
  return trimSilence(resample({ samples: audio.samples, rate: audio.sampleRate }, CLIP_RATE), CLIP_RATE);
}
