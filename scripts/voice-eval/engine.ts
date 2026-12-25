/**
 * Runs the app's own voice code outside the app: the same service, worker, models and text preparation as in a race,
 * with a message port in place of Electron's utility process.
 */
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { NeuralVoiceService, type WorkerHandle } from "../../app/main/neuralVoice";
import type { WorkerReply, WorkerRequest } from "../../app/main/neuralVoiceProtocol";
import { modelDir } from "../../app/main/voiceModel";
import { NEURAL_MODEL, neuralVoice, type VoiceEngine } from "../../app/shared/neuralVoice";

const require = createRequire(import.meta.url);

/** The worker talks to `process.parentPort`: here, to this pair of emitters in the same process. */
function inProcessWorker(engine: VoiceEngine): () => WorkerHandle {
  const toWorker = new EventEmitter();
  const toService = new EventEmitter();
  let loaded: Promise<unknown> | undefined;
  return () => {
    (process as { parentPort?: unknown }).parentPort = {
      postMessage: (reply: WorkerReply) => toService.emit("message", reply),
      on: (_event: "message", listener: (event: { data: WorkerRequest }) => void) => toWorker.on("message", listener),
    };
    loaded ??= engine === "pocket" ? import("../../app/main/pocketVoiceWorker") : import("../../app/main/neuralVoiceWorker");
    return {
      postMessage: (data) => void loaded!.then(() => toWorker.emit("message", { data })),
      onMessage: (callback) => void toService.on("message", callback),
      onExit: () => undefined,
      kill: () => undefined,
    };
  };
}

/** The voice service of the app for one engine, with the models of `dir` (the app's "voices" folder). */
export async function openVoice(dir: string, voiceId: string): Promise<NeuralVoiceService> {
  const engine = neuralVoice(voiceId)?.engine ?? "supertonic";
  const service = new NeuralVoiceService({
    engine,
    modelDir: engine === "pocket" ? dir : modelDir(dir, NEURAL_MODEL),
    addonPath: engine === "pocket" ? require.resolve("onnxruntime-node") : require.resolve(`sherpa-onnx-${process.platform === "win32" ? "win" : process.platform}-${process.arch}/sherpa-onnx.node`),
    fork: inProcessWorker(engine),
    timeoutMs: 60_000,
    startTimeoutMs: 60_000,
  });
  await service.refresh();
  return service;
}
