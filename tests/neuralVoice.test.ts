import { describe, expect, it, vi } from "vitest";
import { NeuralVoiceService, type WorkerHandle } from "../app/main/neuralVoice";
import type { WorkerReply, WorkerRequest } from "../app/main/neuralVoiceProtocol";
import type { NeuralVoiceStatus } from "../app/shared/neuralVoice";

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

type Behaviour = {
  /** What the worker answers to init. */
  init?: "ready" | "error" | "silent";
  /** What it does with a sentence. */
  synth?: (request: Extract<WorkerRequest, { type: "synthesize" }>, worker: FakeWorker) => void;
};

class FakeWorker implements WorkerHandle {
  received: WorkerRequest[] = [];
  killed = false;
  private messageListeners: ((reply: WorkerReply) => void)[] = [];
  private exitListeners: ((code: number) => void)[] = [];
  constructor(private readonly behaviour: Behaviour) {}
  postMessage(message: WorkerRequest): void {
    this.received.push(message);
    queueMicrotask(() => {
      if (message.type === "init") {
        const init = this.behaviour.init ?? "ready";
        if (init === "ready") this.reply({ type: "ready", sampleRate: 44100, loadMs: 300 });
        else if (init === "error") this.reply({ type: "error", message: "model failed to load" });
      } else if (message.type === "synthesize") {
        (this.behaviour.synth ?? ((r, w) => w.reply({ type: "audio", id: r.id, samples: new Float32Array(4), sampleRate: 44100, ms: 200 })))(message, this);
      }
    });
  }
  reply(message: WorkerReply): void {
    this.messageListeners.forEach((listener) => listener(message));
  }
  exit(code: number): void {
    this.exitListeners.forEach((listener) => listener(code));
  }
  onMessage(callback: (message: WorkerReply) => void): void {
    this.messageListeners.push(callback);
  }
  onExit(callback: (code: number) => void): void {
    this.exitListeners.push(callback);
  }
  kill(): void {
    this.killed = true;
  }
}

function service(behaviour: Behaviour = {}, options: { addon?: boolean; installed?: boolean; timeoutMs?: number; startTimeoutMs?: number } = {}) {
  const workers: FakeWorker[] = [];
  const statuses: NeuralVoiceStatus[] = [];
  const voice = new NeuralVoiceService({
    modelDir: "/models/test",
    addonPath: options.addon === false ? undefined : "/addon/sherpa-onnx.node",
    fork: () => {
      const worker = new FakeWorker(behaviour);
      workers.push(worker);
      return worker;
    },
    onStatus: (status) => statuses.push(status),
    isInstalled: async () => options.installed ?? true,
    download: async (_dir, _spec, { onProgress }) => {
      onProgress?.(50);
      return { ok: true };
    },
    timeoutMs: options.timeoutMs ?? 50,
    startTimeoutMs: options.startTimeoutMs ?? 50,
  });
  return { voice, workers, statuses };
}

const request = { text: "Hold 340 watts.", language: "en" as const, voice: "neural:M4" };

describe("neural voice service", () => {
  it("starts the worker on first use and synthesizes with the voice's speaker, numbers spelled out", async () => {
    const { voice, workers } = service();
    await voice.refresh();
    const result = await voice.synthesize(request);
    expect(result.ok).toBe(true);
    expect(workers).toHaveLength(1);
    const sent = workers[0]!.received.find((m) => m.type === "synthesize");
    expect(sent).toMatchObject({ text: "Hold three hundred forty watts.", sid: 8, language: "en" });
    expect(voice.status()).toEqual({ model: "ready", engine: "ready" });
    // The same worker reads the next sentence.
    await voice.synthesize(request);
    expect(workers).toHaveLength(1);
  });

  it("spells French the way this voice must be given it to say it right", async () => {
    const { voice, workers } = service();
    await voice.refresh();
    await voice.synthesize({ text: "Tiens 320 watts.", language: "fr", voice: "neural:M2" });
    expect(workers[0]!.received.find((m) => m.type === "synthesize")).toMatchObject({ text: "Tiens trois cent vint watte." });
  });

  it("is unavailable without the native runtime, and answers with an error instead of throwing", async () => {
    const { voice, workers } = service({}, { addon: false });
    await voice.refresh();
    expect(voice.status().engine).toBe("unavailable");
    expect((await voice.synthesize(request)).ok).toBe(false);
    expect(workers).toHaveLength(0);
  });

  it("does not start before the model is downloaded, then downloads with progress", async () => {
    const { voice, workers, statuses } = service({}, { installed: false });
    await voice.refresh();
    expect(voice.status().model).toBe("missing");
    expect((await voice.synthesize(request)).ok).toBe(false);
    expect(workers).toHaveLength(0);
    const final = await voice.download();
    expect(final.model).toBe("ready");
    expect(statuses.some((s) => s.model === "downloading" && s.percent === 50)).toBe(true);
    expect((await voice.synthesize(request)).ok).toBe(true);
  });

  it("reports a failed download in the status", async () => {
    const voice = new NeuralVoiceService({
      modelDir: "/models/test",
      addonPath: "/addon",
      fork: () => new FakeWorker({}),
      isInstalled: async () => false,
      download: async () => ({ ok: false, error: "voice.bin is damaged (checksum mismatch)." }),
    });
    const status = await voice.download();
    expect(status).toMatchObject({ model: "failed", downloadError: "voice.bin is damaged (checksum mismatch)." });
  });

  it("marks the engine failed when the model cannot load, until the rider tries again", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { voice, workers } = service({ init: "error" });
    await voice.refresh();
    const result = await voice.synthesize(request);
    expect(result).toEqual({ ok: false, error: "Its engine did not start." });
    expect(voice.status()).toMatchObject({ engine: "failed", engineError: "Its engine did not start." });
    expect(log).toHaveBeenCalledWith("Natural voice not started:", "model failed to load");
    log.mockRestore();
    expect(workers[0]!.killed).toBe(true);
    // No new attempt on every sentence.
    await voice.synthesize(request);
    expect(workers).toHaveLength(1);
    expect(voice.resetEngine().engine).toBe("idle");
  });

  it("forgets what failed when the language changes, the reasons being in the former one", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { voice } = service({ init: "error" });
    await voice.refresh();
    await voice.synthesize(request);
    expect(voice.status().engine).toBe("failed");
    voice.forgetFailures();
    expect(voice.status()).toEqual({ model: "ready", engine: "idle" });
    log.mockRestore();

    const cut = new NeuralVoiceService({ modelDir: "/models/test", addonPath: "/addon", fork: () => new FakeWorker({}), isInstalled: async () => false, download: async () => ({ ok: false, error: "The disk is full." }) });
    await cut.download();
    cut.forgetFailures();
    expect(cut.status()).toEqual({ model: "missing", engine: "idle" });
  });

  it("gives up on a worker that never finishes loading", async () => {
    const { voice } = service({ init: "silent" });
    await voice.refresh();
    expect((await voice.synthesize(request)).ok).toBe(false);
    expect(voice.status().engineError).toMatch(/too long to start/);
  });

  it("keeps speaking after timeouts separated by a successful sentence", async () => {
    const behaviour: Behaviour = {};
    const { voice } = service(behaviour);
    await voice.refresh();
    for (let i = 0; i < 2; i++) {
      behaviour.synth = () => undefined;
      expect((await voice.synthesize(request)).ok).toBe(false);
      delete behaviour.synth;
      expect((await voice.synthesize(request)).ok).toBe(true);
    }
  });

  it("stays off after two consecutive startup failures", async () => {
    const { voice } = service({ init: "silent" });
    await voice.refresh();
    await voice.synthesize(request);
    await voice.synthesize(request);
    expect(voice.status().engine).toBe("failed");
  });

  it.each(["loading", "speaking"])("answers interrupted requests on reset while %s and protects the replacement", async phase => {
    const behaviour: Behaviour = { init: phase === "loading" ? "silent" : "ready", synth: () => undefined };
    const { voice } = service(behaviour);
    await voice.refresh();
    const old = voice.synthesize(request);
    await flush();
    voice.resetEngine();
    behaviour.init = "ready";
    delete behaviour.synth;
    const next = voice.synthesize(request);
    expect(await Promise.race([old, flush()])).toMatchObject({ ok: false });
    expect((await next).ok).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 70));
    expect(voice.engineStatus().engine).toBe("ready");
  });

  it("warms the replacement before another sentence is requested", async () => {
    const { voice } = service({ synth: (_, worker) => worker.exit(1) });
    await voice.refresh();
    expect((await voice.synthesize(request)).ok).toBe(false);
    await flush();
    expect(voice.engineStatus().engine).toBe("ready");
  });

  it("releases the previous voice engine when switching in either direction", async () => {
    const slot = {};
    const options = {
      slot, modelDir: "/models", addonPath: "/runtime", isInstalled: async () => true,
      fork: () => new FakeWorker({ synth: () => undefined }),
    };
    const supertonic = new NeuralVoiceService(options);
    const pocket = new NeuralVoiceService({ ...options, engine: "pocket" });
    await Promise.all([supertonic.refresh(), pocket.refresh()]);
    const old = supertonic.synthesize(request);
    await flush();
    pocket.prepare("neural:pocket-alba");
    await flush();
    expect(supertonic.engineStatus().engine).toBe("idle");
    expect((await old).ok).toBe(false);
    expect(pocket.engineStatus().engine).toBe("ready");
    supertonic.prepare();
    await flush();
    expect(pocket.engineStatus().engine).toBe("idle");
    expect(supertonic.engineStatus().engine).toBe("ready");
  });

  it("treats a sentence that never comes back as a hung worker", async () => {
    const { voice, workers } = service({ synth: () => undefined });
    await voice.refresh();
    const result = await voice.synthesize(request);
    expect(result).toEqual({ ok: false, error: "The natural voice stopped answering." });
    expect(workers[0]!.killed).toBe(true);
  });

  it("keeps the engine after one failed sentence, and says so until a sentence succeeds", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let fail = true;
    const { voice } = service({
      synth: (r, worker) =>
        fail
          ? worker.reply({ type: "error", id: r.id, message: "bad input" })
          : worker.reply({ type: "audio", id: r.id, samples: new Float32Array(2), sampleRate: 44100, ms: 100 }),
    });
    await voice.refresh();
    expect(await voice.synthesize(request)).toEqual({ ok: false, error: "bad input" });
    expect(voice.status()).toMatchObject({ engine: "ready", engineError: "engine error" });
    expect(log).toHaveBeenCalledWith("Natural voice, sentence not read:", "bad input");
    log.mockRestore();
    fail = false;
    expect((await voice.synthesize(request)).ok).toBe(true);
    expect(voice.status().engineError).toBeUndefined();
  });

  it("refuses unknown voices and empty text without touching the worker", async () => {
    const { voice, workers } = service();
    await voice.refresh();
    expect(await voice.synthesize({ ...request, voice: "neural:X1" })).toEqual({ ok: false, error: "Unknown voice." });
    expect(await voice.synthesize({ ...request, text: "   " })).toEqual({ ok: false, error: "Nothing to say." });
    expect(workers).toHaveLength(0);
  });

  it("shares one download between concurrent requests", async () => {
    let downloads = 0;
    const voice = new NeuralVoiceService({
      modelDir: "/models/test",
      addonPath: "/addon",
      fork: () => new FakeWorker({}),
      isInstalled: async () => false,
      download: async () => {
        downloads++;
        await flush();
        return { ok: true };
      },
    });
    await Promise.all([voice.download(), voice.download()]);
    expect(downloads).toBe(1);
  });
});

describe("Pocket worker", () => {
  const alba = { ...request, voice: "neural:pocket-alba" };
  const estelle = { language: "fr" as const, voice: "neural:pocket-estelle", text: "Tiens 340 watts." };

  function pocket(behaviour: Behaviour, timeoutMs?: number) {
    const workers: FakeWorker[] = [];
    const downloads: string[] = [];
    const voice = new NeuralVoiceService({
      engine: "pocket",
      timeoutMs,
      modelDir: "/models",
      addonPath: "/runtime",
      fork: () => {
        const worker = new FakeWorker(behaviour);
        workers.push(worker);
        return worker;
      },
      download: async (_dir, spec) => {
        downloads.push(spec.id);
        return { ok: true };
      },
    });
    return { voice, workers, downloads };
  }

  it("downloads independently, streams in order and reuses the process across languages", async () => {
    const { voice, workers, downloads } = pocket({ synth: (r, worker) => {
      for (const sample of [1, 2]) worker.reply({ type: "chunk", id: r.id, samples: Float32Array.of(sample) });
      worker.reply({ type: "end", id: r.id });
      worker.reply({ type: "chunk", id: r.id, samples: Float32Array.of(3) });
    } });
    await voice.download("pocket-fr");
    expect(downloads).toEqual([expect.stringMatching(/^pocket-fr-/)]);
    expect((await voice.synthesize(alba)).ok).toBe(false);
    expect((await voice.synthesize({ ...alba, language: "fr" })).ok).toBe(false);
    const samples: number[] = [];
    expect(await voice.synthesize(estelle, chunk => samples.push(...chunk))).toEqual({ ok: true, streamed: true });
    expect(samples).toEqual([1, 2]);
    expect(workers[0]!.received[1]).toMatchObject({ voice: estelle.voice, language: "fr", text: "Tiens trois cent quarante watts." });
    await voice.download("pocket-en");
    expect((await voice.synthesize(alba)).ok).toBe(true);
    expect(workers).toHaveLength(1);
  });

  it("keeps a long Pocket sentence and its lookahead alive while audio arrives", async () => {
    const { voice } = pocket({ synth: (r, worker) => {
      if (r.text === "Next.") {
        setTimeout(() => worker.reply({ type: "end", id: r.id }), 150);
        return;
      }
      for (const ms of [60, 120]) {
        setTimeout(() => worker.reply({ type: "chunk", id: r.id, samples: Float32Array.of(ms) }), ms);
      }
      setTimeout(() => worker.reply({ type: "end", id: r.id }), 140);
    } }, 100);
    await voice.download("pocket-en");
    const samples: number[] = [];
    const current = voice.synthesize(alba, chunk => samples.push(...chunk));
    const next = voice.synthesize({ ...alba, text: "Next." });
    expect((await current).ok).toBe(true);
    expect((await next).ok).toBe(true);
    expect(samples).toEqual([60, 120]);
  });

  it("cancels a request and ignores its late chunks", async () => {
    const { voice, workers } = pocket({ synth: () => undefined });
    await voice.download("pocket-en");
    const controller = new AbortController();
    const samples: number[] = [];
    const result = voice.synthesize(alba, chunk => samples.push(...chunk), controller.signal);
    await flush();
    controller.abort();
    expect((await result).ok).toBe(false);
    expect(workers[0]!.received.at(-1)).toEqual({ type: "cancel", id: 1 });
    workers[0]!.reply({ type: "chunk", id: 1, samples: Float32Array.of(1) });
    expect(samples).toHaveLength(0);
    expect(voice.engineStatus().engine).toBe("ready");
  });

  it("settles partial streams and turns the voice off when it crashes on every sentence", async () => {
    const behaviour: Behaviour = { synth: (r, worker) => {
      worker.reply({ type: "chunk", id: r.id, samples: Float32Array.of(1) });
      worker.exit(1);
    } };
    const { voice } = pocket(behaviour);
    await voice.download("pocket-en");
    for (let i = 0; i < 2; i++) expect((await voice.synthesize(alba)).ok).toBe(false);
    expect(voice.engineStatus().engine).toBe("failed");
    behaviour.synth = (r, worker) => worker.reply({ type: "end", id: r.id });
    expect((await voice.synthesize(alba)).ok).toBe(false);
  });
});
