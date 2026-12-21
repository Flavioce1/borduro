/**
 * Utility process that runs the neural voice (sherpa-onnx, native code). It lives apart from the main process
 * so that a crash in native code can only silence the neural voice, never take the app down, and so that the
 * synthesis never holds up the window. Messages are described in ./neuralVoiceProtocol.ts.
 */
import { createRequire } from "node:module";
import path from "node:path";
import type { WorkerReply, WorkerRequest } from "./neuralVoiceProtocol";
import { NEURAL_MODEL } from "../shared/neuralVoice";

/** The few functions of the sherpa-onnx addon used here (sherpa-onnx-node, non-streaming-tts.js). */
interface SherpaAddon {
  createOfflineTtsAsync(config: unknown): Promise<unknown>;
  getOfflineTtsSampleRate(handle: unknown): number;
  offlineTtsGenerateAsyncWithConfig(handle: unknown, request: unknown): Promise<{ samples: Float32Array; sampleRate: number }>;
}

const port = process.parentPort;
let addon: SherpaAddon | undefined;
let handle: unknown;
/** sherpa-onnx is not documented as safe for concurrent calls on one handle: one synthesis at a time. */
const active = new Set<number>();
let queue: Promise<void> = Promise.resolve();

const reply = (message: WorkerReply) => port.postMessage(message);
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function init(addonPath: string, modelDir: string, numThreads: number): Promise<WorkerReply> {
  const started = performance.now();
  addon = createRequire(import.meta.url)(addonPath) as SherpaAddon;
  const file = (role: string) => {
    const entry = NEURAL_MODEL.files.find((item) => item.name === role || item.name.startsWith(`${role}.`));
    if (!entry) throw new Error(`Missing model file: ${role}`);
    return path.join(modelDir, entry.name);
  };
  handle = await addon.createOfflineTtsAsync({
    model: {
      supertonic: {
        durationPredictor: file("duration_predictor"),
        textEncoder: file("text_encoder"),
        vectorEstimator: file("vector_estimator"),
        vocoder: file("vocoder"),
        ttsJson: file("tts.json"),
        unicodeIndexer: file("unicode_indexer.bin"),
        voiceStyle: file("voice.bin"),
      },
      numThreads,
      provider: "cpu",
      debug: 0,
    },
    maxNumSentences: 1,
  });
  // The first synthesis is slower (memory allocation): do it now, not on the rider's first question.
  await generate("Go.", "en", 0, 1, 1);
  return { type: "ready", sampleRate: addon.getOfflineTtsSampleRate(handle), loadMs: Math.round(performance.now() - started) };
}

function generate(text: string, language: string, sid: number, numSteps: number, speed: number) {
  if (!addon || !handle) throw new Error("Neural voice not started");
  return addon.offlineTtsGenerateAsyncWithConfig(handle, {
    text,
    // Electron forbids buffers that point into native memory: let the addon copy the samples.
    enableExternalBuffer: false,
    generationConfig: { sid, speed, numSteps, extra: { lang: language } },
  });
}

port.on("message", ({ data }: { data: WorkerRequest }) => {
  if (data.type === "cancel") {
    active.delete(data.id);
    return;
  }
  if (data.type === "synthesize") active.add(data.id);
  const run = async (): Promise<WorkerReply> => {
    try {
      if (data.type === "init") return await init(data.addonPath, data.modelDir, data.numThreads);
      if (!("sid" in data)) throw new Error("Expected Supertonic speaker");
      const started = performance.now();
      const audio = await generate(data.text, data.language, data.sid, data.numSteps, data.speed);
      return { type: "audio", id: data.id, samples: audio.samples, sampleRate: audio.sampleRate, ms: Math.round(performance.now() - started) };
    } catch (e) {
      return { type: "error", id: data.type === "synthesize" ? data.id : undefined, message: errorText(e) };
    }
  };
  queue = queue.then(async () => {
    if (data.type === "synthesize" && !active.has(data.id)) return;
    const result = await run();
    if (data.type === "init" || active.delete(data.id)) reply(result);
  });
});
