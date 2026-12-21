import { spellNumbers } from "../../src/coach/numberWords";
import { t } from "../shared/i18n";
import {
  NEURAL_MODEL,
  NEURAL_SYNTHESIS,
  neuralVoice,
  type NeuralModelSpec,
  type ModelStatus,
  type EngineStatus,
  type NeuralSynthesisRequest,
  type NeuralSynthesisResult,
  type NeuralVoiceStatus,
} from "../shared/neuralVoice";
import type { WorkerReply, WorkerRequest } from "./neuralVoiceProtocol";
import { downloadModel, isModelInstalled, type DownloadOptions, type DownloadResult } from "./voiceModel";

/**
 * The neural voice seen from the main process: whether its model is downloaded, the download itself, and the
 * utility process that synthesizes (started on first use, restarted once after a crash). Every failure ends in
 * an `{ ok: false }` answer and a status the Settings show: the window then speaks with a system voice.
 * Electron is injected (`fork`), so this file runs in the unit tests.
 */

export interface WorkerHandle {
  postMessage(message: WorkerRequest): void;
  onMessage(callback: (message: WorkerReply) => void): void;
  onExit(callback: (code: number) => void): void;
  kill(): void;
}

export interface NeuralVoiceOptions {
  modelDir: string;
  /** Path of the sherpa-onnx native addon; undefined when this system has none (the neural voice is then unavailable). */
  addonPath: string | undefined;
  fork: () => WorkerHandle;
  onStatus?: (status: NeuralVoiceStatus) => void;
  spec?: NeuralModelSpec;
  download?: (dir: string, spec: NeuralModelSpec, options: DownloadOptions) => Promise<DownloadResult>;
  isInstalled?: (dir: string, spec: NeuralModelSpec) => Promise<boolean>;
  /** Longest wait for one sentence before the worker is considered stuck. */
  timeoutMs?: number;
  /** Longest wait for the model to load. */
  startTimeoutMs?: number;
}

/** Longer text is cut into sentences by the window; this only protects the worker from a runaway string. */
const MAX_TEXT = 1000;
/** After this many crashes the neural voice stays off until the rider asks to try again. */
const MAX_CRASHES = 2;

interface Pending {
  resolve: (result: NeuralSynthesisResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** Downloads are independent even when two languages share a worker. */
export class VoiceModel {
  private state: ModelStatus = { model: "missing" };
  private downloading: Promise<ModelStatus> | undefined;

  constructor(
    readonly dir: string,
    private readonly spec: NeuralModelSpec,
    private readonly changed: () => void,
    private readonly options: Pick<NeuralVoiceOptions, "download" | "isInstalled"> = {},
  ) {}

  status(): ModelStatus {
    return { ...this.state };
  }

  private set(patch: Partial<ModelStatus>): void {
    this.state = { ...this.state, ...patch };
    this.changed();
  }

  /** Reads whether the model is on disk (at startup, and after the folder may have changed). */
  async refresh(): Promise<ModelStatus> {
    if (this.downloading) return this.status();
    const installed = await (this.options.isInstalled ?? isModelInstalled)(this.dir, this.spec);
    if (this.downloading) return this.status();
    if (installed) this.set({ model: "ready", percent: undefined, downloadError: undefined });
    else if (this.state.model === "ready") this.set({ model: "missing" });
    return this.status();
  }

  /** Downloads the model; a second call while one runs waits for the same download. */
  download(): Promise<ModelStatus> {
    this.downloading ??= (async () => {
      this.set({ model: "downloading", percent: 0, downloadError: undefined });
      const result = await (this.options.download ?? downloadModel)(this.dir, this.spec, {
        onProgress: (percent) => this.set({ percent }),
      });
      if (result.ok) this.set({ model: "ready", percent: undefined });
      else this.set({ model: "failed", percent: undefined, downloadError: result.error });
      return this.status();
    })().finally(() => {
      this.downloading = undefined;
    });
    return this.downloading;
  }

}

export class NeuralVoiceService {
  private state: EngineStatus;
  private worker: WorkerHandle | undefined;
  private starting: Promise<boolean> | undefined;
  private onReady: ((reply: WorkerReply) => void) | undefined;
  readonly model: VoiceModel;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private crashes = 0;


  constructor(private readonly options: NeuralVoiceOptions) {
    this.model = new VoiceModel(options.modelDir, options.spec ?? NEURAL_MODEL, () => options.onStatus?.(this.status()), options);
    this.state = { engine: options.addonPath ? "idle" : "unavailable" };
  }

  engineStatus(): EngineStatus {
    return { ...this.state };
  }

  status(): NeuralVoiceStatus {
    return { ...this.model.status(), ...this.state };
  }

  private set(patch: Partial<EngineStatus>): void {
    const next = { ...this.state, ...patch };
    for (const key of Object.keys(patch) as (keyof EngineStatus)[]) if (patch[key] === undefined) delete next[key];
    this.state = next;
    this.options.onStatus?.(this.status());
  }

  refresh(): Promise<NeuralVoiceStatus> {
    return this.model.refresh().then(() => this.status());
  }

  download(): Promise<NeuralVoiceStatus> {
    return this.model.download().then(() => this.status());
  }

  /** Starts the engine ahead of the first sentence (the race window opens, a voice is tested). */
  prepare(): void {
    void this.ensureStarted();
  }

  /** After a failure, lets the engine start again on the next sentence. */
  resetEngine(): NeuralVoiceStatus {
    this.stopWorker();
    this.crashes = 0;
    if (this.state.engine !== "unavailable") this.set({ engine: "idle", engineError: undefined });
    return this.status();
  }

  private ensureStarted(): Promise<boolean> {
    if (this.worker && this.state.engine === "ready") return Promise.resolve(true);
    if (this.starting) return this.starting;
    const addonPath = this.options.addonPath;
    if (!addonPath || this.model.status().model !== "ready" || this.state.engine === "failed") return Promise.resolve(false);
    this.starting = new Promise<boolean>((resolve) => {
      this.set({ engine: "starting", engineError: undefined });
      let worker: WorkerHandle;
      try {
        worker = this.options.fork();
      } catch (e) {
        this.fail(e instanceof Error ? e.message : String(e));
        resolve(false);
        return;
      }
      this.worker = worker;
      const timer = setTimeout(() => {
        this.onReady = undefined;
        this.crash(t("The natural voice took too long to start."));
        resolve(false);
      }, this.options.startTimeoutMs ?? 20_000);
      this.onReady = (reply) => {
        clearTimeout(timer);
        this.onReady = undefined;
        if (reply.type === "ready") {
          this.set({ engine: "ready", engineError: undefined });
          resolve(true);
        } else {
          this.stopWorker();
          this.fail(reply.type === "error" ? reply.message : t("Unexpected answer from the natural voice."));
          resolve(false);
        }
      };
      worker.onMessage((reply) => this.handle(worker, reply));
      worker.onExit((code) => {
        if (this.worker !== worker) return;
        this.worker = undefined;
        clearTimeout(timer);
        if (this.onReady) {
          this.onReady = undefined;
          resolve(false);
        }
        this.crash(t("The natural voice stopped unexpectedly (code {code}).", { code }));
      });
      worker.postMessage({ type: "init", addonPath, modelDir: this.options.modelDir, numThreads: NEURAL_SYNTHESIS.numThreads });
    }).finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  private handle(worker: WorkerHandle, reply: WorkerReply): void {
    if (worker !== this.worker) return;
    if (reply.type === "ready" || (reply.type === "error" && reply.id === undefined)) {
      this.onReady?.(reply);
      return;
    }
    const pending = this.pending.get(reply.id ?? -1);
    if (!pending) return;
    this.pending.delete(reply.id ?? -1);
    clearTimeout(pending.timer);
    if (reply.type === "audio") {
      if (this.state.engineError) this.set({ engineError: undefined });
      pending.resolve({ ok: true, samples: reply.samples, sampleRate: reply.sampleRate, ms: reply.ms });
    } else {
      // One sentence failed but the engine still runs: the system voice reads it, and the Settings say why.
      this.set({ engineError: reply.message });
      pending.resolve({ ok: false, error: reply.message });
    }
  }

  private fail(message: string): void {
    this.set({ engine: "failed", engineError: message });
  }

  /** The worker died or hung: answer every waiting sentence, and allow one restart before giving up. */
  private crash(message: string): void {
    this.stopWorker();
    this.crashes++;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: message });
      this.pending.delete(id);
    }
    if (this.crashes >= MAX_CRASHES) this.fail(message);
    else this.set({ engine: "idle", engineError: message });
  }

  private stopWorker(): void {
    const worker = this.worker;
    this.worker = undefined;
    try {
      worker?.kill();
    } catch {
      // Already gone.
    }
  }

  /** Synthesizes one sentence; never throws. */
  async synthesize(request: NeuralSynthesisRequest): Promise<NeuralSynthesisResult> {
    const voice = neuralVoice(request.voice);
    if (voice?.engine !== "supertonic") return { ok: false, error: t("Unknown voice.") };
    const text = spellNumbers(request.text, request.language).trim();
    if (!text) return { ok: false, error: t("Nothing to say.") };
    if (text.length > MAX_TEXT) return { ok: false, error: t("Text too long for one sentence.") };
    if (!(await this.ensureStarted())) {
      return { ok: false, error: this.state.engineError ?? this.model.status().downloadError ?? t("The natural voice is not ready.") };
    }
    const worker = this.worker;
    if (!worker) return { ok: false, error: t("The natural voice is not ready.") };
    const id = this.nextId++;
    return new Promise<NeuralSynthesisResult>((resolve) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.crash(t("The natural voice stopped answering."));
      }, this.options.timeoutMs ?? 10_000);
      this.pending.set(id, { resolve, timer });
      worker.postMessage({
        type: "synthesize",
        id,
        text,
        language: request.language,
        sid: voice.sid,
        numSteps: NEURAL_SYNTHESIS.numSteps,
        speed: NEURAL_SYNTHESIS.speed,
      });
    });
  }

  dispose(): void {
    this.stopWorker();
  }
}
