import { respellFrench } from "../../src/coach/frenchVoice";
import { spellNumbers } from "../../src/coach/numberWords";
import { t } from "../shared/i18n";
import {
  NEURAL_MODEL,
  NEURAL_MODELS,
  type ModelKey,
  type VoiceEngine,
  type NeuralVoice,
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
import { downloadModel, isModelInstalled, modelDir, type DownloadOptions, type DownloadResult } from "./voiceModel";

/**
 * The neural voice seen from the main process: whether its model is downloaded, the download itself, and the
 * utility process that synthesizes (started on first use, restarted once after a crash). Every failure ends in
 * an `{ ok: false }` answer and a status the Settings show: the window then speaks with a system voice.
 * Electron is injected (`fork`), so this file runs in the unit tests.
 */

export interface WorkerHandle<Request = WorkerRequest, Reply = WorkerReply> {
  postMessage(message: Request): void;
  onMessage(callback: (message: Reply) => void): void;
  onExit(callback: (code: number) => void): void;
  kill(): void;
}

export interface NeuralVoiceOptions {
  modelDir: string;
  engine?: VoiceEngine;
  /** Services sharing this slot keep only one model process resident. */
  slot?: { current?: NeuralVoiceService };
  /** Native addon or runtime package. */
  addonPath: string | undefined;
  fork: () => WorkerHandle;
  onStatus?: (status: NeuralVoiceStatus) => void;
  spec?: NeuralModelSpec;
  download?: (dir: string, spec: NeuralModelSpec, options: DownloadOptions) => Promise<DownloadResult>;
  isInstalled?: (dir: string, spec: NeuralModelSpec) => Promise<boolean>;
  /** Longest silence during synthesis before the worker is considered stuck. */
  timeoutMs?: number;
  /** Longest wait for the model to load. */
  startTimeoutMs?: number;
}

/** Longer text is cut into sentences by the window; this only protects the worker from a runaway string. */
const MAX_TEXT = 1000;
/** After this many consecutive crashes the neural voice stays off until the rider asks to try again. */
const MAX_CRASHES = 2;

/** The engine only has words of its own, in English: they go to the log. */
const notStarted = (reason: unknown): string => {
  console.error("Natural voice not started:", reason);
  return t("Its engine did not start.");
};

interface Pending {
  resolve: (result: NeuralSynthesisResult) => void;
  chunk?: (samples: Float32Array) => void;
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

  forgetFailure(): void {
    if (this.state.model === "failed") this.set({ model: "missing", downloadError: undefined });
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
  private onReady: ((reply?: WorkerReply) => void) | undefined;
  private readonly models = new Map<ModelKey, VoiceModel>();
  private readonly engine: VoiceEngine;
  private readonly defaultKey: ModelKey;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private crashes = 0;
  private lastVoice?: NeuralVoice;

  constructor(private readonly options: NeuralVoiceOptions) {
    this.engine = options.engine ?? "supertonic";
    this.defaultKey = this.engine === "supertonic" ? "supertonic" : "pocket-fr";
    const changed = () => options.onStatus?.(this.status());
    if (this.engine === "supertonic") {
      this.models.set("supertonic", new VoiceModel(options.modelDir, options.spec ?? NEURAL_MODEL, changed, options));
    } else {
      for (const key of ["pocket-fr", "pocket-en"] as const) {
        const spec = NEURAL_MODELS[key];
        this.models.set(key, new VoiceModel(modelDir(options.modelDir, spec), spec, changed, options));
      }
    }
    this.state = { engine: options.addonPath ? "idle" : "unavailable" };
  }

  engineStatus(): EngineStatus {
    return { ...this.state };
  }

  modelStatus(key: ModelKey): ModelStatus {
    return this.models.get(key)!.status();
  }

  status(key = this.defaultKey): NeuralVoiceStatus {
    return { ...this.modelStatus(key), ...this.state };
  }

  private set(patch: Partial<EngineStatus>): void {
    const next = { ...this.state, ...patch };
    for (const key of Object.keys(patch) as (keyof EngineStatus)[]) if (patch[key] === undefined) delete next[key];
    this.state = next;
    this.options.onStatus?.(this.status());
  }

  refresh(): Promise<NeuralVoiceStatus> {
    return Promise.all([...this.models.values()].map(model => model.refresh())).then(() => this.status());
  }

  download(key = this.defaultKey): Promise<NeuralVoiceStatus> {
    return this.models.get(key)!.download().then(() => this.status(key));
  }

  /** Starts the engine ahead of the first sentence (the race window opens, a voice is tested). */
  prepare(id = "neural:M4"): void {
    const voice = neuralVoice(id);
    if (voice?.engine === this.engine) void this.ensureStarted(voice);
  }

  /** After a failure, lets the engine start again on the next sentence. */
  resetEngine(): NeuralVoiceStatus {
    this.stopWorker();
    this.crashes = 0;
    if (this.state.engine !== "unavailable") this.set({ engine: "idle", engineError: undefined });
    return this.status();
  }

  /** Their reasons are in the language of the moment: with another one, what failed can be tried again. */
  forgetFailures(): void {
    for (const model of this.models.values()) model.forgetFailure();
    if (this.state.engine === "failed") this.resetEngine();
    else if (this.state.engineError) this.set({ engineError: undefined });
  }

  private ensureStarted(voice: NeuralVoice): Promise<boolean> {
    if (this.modelStatus(voice.model).model !== "ready") return Promise.resolve(false);
    this.lastVoice = voice;
    if (this.worker && this.state.engine === "ready") return Promise.resolve(true);
    if (this.starting) return this.starting;
    const addonPath = this.options.addonPath;
    if (!addonPath || this.state.engine === "failed") return Promise.resolve(false);
    const slot = this.options.slot;
    if (slot) {
      slot.current?.resetEngine();
      slot.current = this;
    }
    const starting = new Promise<boolean>((resolve) => {
      this.set({ engine: "starting" });
      let worker: WorkerHandle;
      try {
        worker = this.options.fork();
      } catch (e) {
        this.stopWorker();
        this.fail(notStarted(e));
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
        if (!reply) return resolve(false);
        if (reply.type === "ready") {
          this.set({ engine: "ready", engineError: undefined });
          resolve(true);
        } else {
          this.stopWorker();
          this.fail(reply.type === "error" ? notStarted(reply.message) : t("Unexpected answer from the natural voice."));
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
      worker.postMessage({ type: "init", addonPath, voice: voice.id, modelDir: this.options.modelDir, numThreads: NEURAL_SYNTHESIS.numThreads });
    }).finally(() => {
      if (this.starting === starting) this.starting = undefined;
    });
    this.starting = starting;
    return starting;
  }

  private handle(worker: WorkerHandle, reply: WorkerReply): void {
    if (worker !== this.worker) return;
    // The worker speaks one sentence at a time. Lookahead waits while the current one streams.
    for (const request of this.pending.values()) request.timer.refresh();
    if (reply.type === "ready" || (reply.type === "error" && reply.id === undefined)) {
      this.onReady?.(reply);
      return;
    }
    const pending = this.pending.get(reply.id ?? -1);
    if (!pending) return;
    if (reply.type === "chunk") {
      pending.chunk?.(reply.samples);
      return;
    }
    this.pending.delete(reply.id ?? -1);
    clearTimeout(pending.timer);
    if (reply.type === "end" || reply.type === "audio") {
      this.crashes = 0;
      if (this.state.engineError) this.set({ engineError: undefined });
      if (reply.type === "end") pending.resolve({ ok: true, streamed: true });
      else pending.resolve({ ok: true, samples: reply.samples, sampleRate: reply.sampleRate, ms: reply.ms });
    } else {
      // One sentence failed but the engine still runs: the system voice reads it, and the Settings say so.
      console.error("Natural voice, sentence not read:", reply.message);
      this.set({ engineError: t("engine error") });
      pending.resolve({ ok: false, error: reply.message });
    }
  }

  private fail(message: string): void {
    this.set({ engine: "failed", engineError: message });
  }

  /** The worker died or hung: answer every waiting sentence, and allow one restart before giving up. */
  private crash(message: string): void {
    this.stopWorker(message);
    this.crashes++;
    if (this.crashes >= MAX_CRASHES) this.fail(message);
    else {
      this.set({ engine: "idle", engineError: message });
      if (this.lastVoice) void this.ensureStarted(this.lastVoice);
    }
  }

  private stopWorker(message = "Cancelled"): void {
    if (this.options.slot?.current === this) delete this.options.slot.current;
    const worker = this.worker;
    this.worker = undefined;
    this.onReady?.();
    this.starting = undefined;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: message });
      this.pending.delete(id);
    }
    try {
      worker?.kill();
    } catch {
      // Already gone.
    }
  }

  /** Synthesizes one sentence; never throws. */
  async synthesize(request: NeuralSynthesisRequest, chunk?: Pending["chunk"], signal?: AbortSignal): Promise<NeuralSynthesisResult> {
    const voice = neuralVoice(request.voice);
    if (voice?.engine !== this.engine || !voice.languages.includes(request.language)) return { ok: false, error: t("Unknown voice.") };
    const spelled = spellNumbers(request.text, request.language).trim();
    const text = request.language === "fr" && voice.engine !== "pocket" ? respellFrench(spelled) : spelled;
    if (!text) return { ok: false, error: t("Nothing to say.") };
    if (text.length > MAX_TEXT) return { ok: false, error: t("Text too long for one sentence.") };
    if (!(await this.ensureStarted(voice))) {
      return { ok: false, error: this.state.engineError ?? this.modelStatus(voice.model).downloadError ?? t("The natural voice is not ready.") };
    }
    const worker = this.worker;
    if (!worker) return { ok: false, error: t("The natural voice is not ready.") };
    const id = this.nextId++;
    return new Promise<NeuralSynthesisResult>((resolve) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.crash(t("The natural voice stopped answering."));
      }, this.options.timeoutMs ?? 10_000);
      const cancel = () => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        worker.postMessage({ type: "cancel", id });
        resolve({ ok: false, error: "Cancelled" });
      };
      this.pending.set(id, { chunk, timer, resolve: result => {
        signal?.removeEventListener("abort", cancel);
        resolve(result);
      } });
      if (signal?.aborted) return cancel();
      signal?.addEventListener("abort", cancel, { once: true });
      worker.postMessage(voice.engine === "pocket" ? {
        type: "synthesize", id, text, language: request.language, voice: voice.id,
      } : {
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
