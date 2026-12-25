/**
 * Utility process that turns a recording into text with the Parakeet model (sherpa-onnx, native code), apart from the
 * main process for the same reasons as ./neuralVoiceWorker.ts. Started with the addon's path, the model's folder and
 * the number of threads; loads the model, says "ready", then answers one recording at a time. See ./parakeet.ts.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { ParakeetReply, ParakeetRequest } from "./parakeet";

/** The few functions of the sherpa-onnx addon used here (sherpa-onnx-node, non-streaming-asr.js). */
interface SherpaAddon {
  createOfflineRecognizer(config: unknown): unknown;
  createOfflineStream(recognizer: unknown): unknown;
  acceptWaveformOffline(stream: unknown, sound: { sampleRate: number; samples: Float32Array }): void;
  decodeOfflineStream(recognizer: unknown, stream: unknown): void;
  getOfflineStreamResultAsJson(stream: unknown): string;
}

const port = process.parentPort;
const reply = (message: ParakeetReply) => port.postMessage(message);
const [addonPath, modelDir, threads] = process.argv.slice(2) as [string, string, string];
/** The file of the model that plays this role, whatever its precision ("encoder.int8.onnx"). */
const file = (role: string) => path.join(modelDir, fs.readdirSync(modelDir).find((name) => name.startsWith(`${role}.`)) ?? role);

const addon = createRequire(import.meta.url)(addonPath) as SherpaAddon;
const recognizer = addon.createOfflineRecognizer({
  featConfig: { sampleRate: 16_000, featureDim: 80 },
  modelConfig: {
    transducer: { encoder: file("encoder"), decoder: file("decoder"), joiner: file("joiner") },
    tokens: file("tokens"),
    modelType: "nemo_transducer",
    numThreads: Number(threads),
    provider: "cpu",
    debug: 0,
  },
});

function recognize(samples: Float32Array): string {
  const stream = addon.createOfflineStream(recognizer);
  addon.acceptWaveformOffline(stream, { sampleRate: 16_000, samples });
  addon.decodeOfflineStream(recognizer, stream);
  return (JSON.parse(addon.getOfflineStreamResultAsJson(stream)) as { text: string }).text;
}

// The first recognition is slower (memory allocation): do it now, not on the rider's first question.
recognize(new Float32Array(16_000));
reply({ type: "ready" });

port.on("message", ({ data }: { data: ParakeetRequest }) => {
  try {
    reply({ type: "text", id: data.id, text: recognize(data.samples) });
  } catch (e) {
    reply({ type: "error", id: data.id, message: e instanceof Error ? e.message : String(e) });
  }
});
