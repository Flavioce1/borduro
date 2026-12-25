import type { NeuralModelSpec } from "../shared/neuralVoice";
import { VoiceModel, type NeuralVoiceOptions, type WorkerHandle } from "./neuralVoice";

/**
 * Parakeet, a second speech recogniser the rider may download: a larger model than whisper's "base", which hears far
 * more of a breathless question and answers faster, for a bigger download and more memory. It runs in sherpa-onnx, the
 * runtime the app already ships for the natural voice, in a utility process (./parakeetWorker.ts). Whisper stays the
 * default, and takes over whenever this one is missing or fails (./voiceInput.ts).
 * Measurements: docs/DEPLOYMENT.md, section 3.
 *
 * "Parakeet Ultra" is Moondream's fine-tuning of NVIDIA's parakeet-tdt-0.6b-v3 (CC BY 4.0), in the 8-bit export of
 * sherpa-onnx's author. A 4-bit export understands as much for 260 MB less, but only a personal account publishes it.
 */
export const PARAKEET_MODEL: NeuralModelSpec = {
  id: "parakeet-ultra-int8",
  baseUrl: "https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-ultra-int8/resolve/4b0343cafa24552cee726dedd0c36d7aaf97d87d/",
  files: [
    { name: "encoder.int8.onnx", size: 653_312_951, sha256: "11c856ea0e80397aeff33bdb14ff80e7adf67d331da1797626a9c57b16aa1250" },
    { name: "decoder.int8.onnx", size: 11_845_274, sha256: "1fab98fe6c12aded87d2da66272cc9e148d0a0044ce3850a12fe56302ec4a922" },
    { name: "joiner.int8.onnx", size: 6_355_277, sha256: "8a71aaccfdba3d451775507a889afd2257d2e754463fd81095a8c8f290f924c2" },
    { name: "tokens.txt", size: 93_939, sha256: "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d" },
  ],
};

/** Download size in megabytes, as shown to the rider. */
export const PARAKEET_MB = Math.round(PARAKEET_MODEL.files.reduce((sum, file) => sum + file.size, 0) / 1e6);

export type ParakeetRequest = { id: number; samples: Float32Array };
export type ParakeetReply = { type: "ready" } | { type: "text"; id: number; text: string } | { type: "error"; id: number; message: string };
export type ParakeetWorker = WorkerHandle<ParakeetRequest, ParakeetReply>;

export interface ParakeetOptions extends Pick<NeuralVoiceOptions, "addonPath" | "download" | "isInstalled"> {
  /** Folder of the model. */
  dir: string;
  /** Starts parakeetWorker.js with these arguments. */
  fork: (args: string[]) => ParakeetWorker;
  /** The model was found, or its download moved on. */
  onStatus?: () => void;
  /** Longest wait for a text, the loading of the model included. */
  timeoutMs?: number;
}

/** The samples of a 16 kHz mono WAV written by the recorder (44 bytes of header, then 16-bit PCM). */
function wavSamples(wav: Uint8Array): Float32Array {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  return Float32Array.from({ length: Math.floor((wav.byteLength - 44) / 2) }, (_, i) => view.getInt16(44 + i * 2, true) / 32_768);
}

/** After this many failures in a row, whisper answers alone until the app restarts. */
const MAX_FAILURES = 2;
/** Two threads: more do not shorten a question much, and the game needs the others. */
const THREADS = 2;

interface Running {
  worker: ParakeetWorker;
  ready: Promise<void>;
  pending: Map<number, { resolve: (text: string) => void; reject: (error: Error) => void }>;
}

export class Parakeet {
  readonly model: VoiceModel;
  private running: Running | undefined;
  private failures = 0;
  private nextId = 1;

  constructor(private readonly options: ParakeetOptions) {
    this.model = new VoiceModel(options.dir, PARAKEET_MODEL, () => options.onStatus?.(), options);
  }

  /** This system can run it, whether or not the model is downloaded. */
  get supported(): boolean {
    return this.options.addonPath !== undefined && this.failures < MAX_FAILURES;
  }

  get usable(): boolean {
    return this.supported && this.model.status().model === "ready";
  }

  /** Loads the model, which takes a few seconds, ahead of the first question. */
  start(): Running {
    if (this.running) return this.running;
    const worker = this.options.fork([this.options.addonPath ?? "", this.options.dir, String(THREADS)]);
    const pending: Running["pending"] = new Map();
    const ready = new Promise<void>((resolve, reject) => {
      worker.onMessage((reply) => {
        if (reply.type === "ready") return resolve();
        const asked = pending.get(reply.id);
        pending.delete(reply.id);
        if (reply.type === "text") asked?.resolve(reply.text);
        else asked?.reject(new Error(reply.message));
      });
      worker.onExit((code) => {
        const error = new Error(`The speech worker stopped (code ${code})`);
        reject(error);
        for (const asked of pending.values()) asked.reject(error);
        if (this.running?.worker === worker) this.running = undefined;
      });
    });
    // Reported by the question that needs it, not by a start ahead of time.
    ready.catch(() => undefined);
    return (this.running = { worker, ready, pending });
  }

  /** The words of a recording; rejects when the worker cannot start, crashes or takes too long. */
  async transcribe(wav: Uint8Array): Promise<string> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const { worker, ready, pending } = this.start();
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("The speech worker took too long")), this.options.timeoutMs ?? 10_000);
      });
      await Promise.race([ready, late]);
      const text = new Promise<string>((resolve, reject) => {
        const id = this.nextId++;
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, samples: wavSamples(wav) });
      });
      const heard = await Promise.race([text, late]);
      this.failures = 0;
      return heard;
    } catch (e) {
      this.failures++;
      this.stop();
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Stops the worker, which gives the memory of the model back. */
  stop(): void {
    this.running?.worker.kill();
    this.running = undefined;
  }
}
