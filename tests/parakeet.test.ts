import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Parakeet, PARAKEET_MODEL, type ParakeetReply, type ParakeetRequest, type ParakeetWorker } from "../app/main/parakeet";
import { VoiceInput } from "../app/main/voiceInput";
import { silentWav16k, WHISPER_MODELS, type WhisperStatus } from "../app/main/whisper";

/** A worker that loads, then writes the same text for every recording ("crash": it dies instead). */
class FakeWorker implements ParakeetWorker {
  received: ParakeetRequest[] = [];
  killed = false;
  reply: (message: ParakeetReply) => void = () => undefined;
  private exit: (code: number) => void = () => undefined;
  constructor(
    readonly args: string[],
    private readonly behaviour: { text?: string; load?: "crash" | "silent" | number; answer?: "crash" | "silent" | "error" },
  ) {
    if (typeof behaviour.load === "number") setTimeout(() => this.reply({ type: "ready" }), behaviour.load);
    else if (behaviour.load !== "silent") queueMicrotask(() => (behaviour.load === "crash" ? this.exit(1) : this.reply({ type: "ready" })));
  }
  postMessage(message: ParakeetRequest): void {
    this.received.push(message);
    const { answer, text = "Can I attack?" } = this.behaviour;
    if (answer === "silent") return;
    queueMicrotask(() => {
      if (answer === "crash") this.exit(9);
      else this.reply(answer === "error" ? { type: "error", id: message.id, message: "bad sound" } : { type: "text", id: message.id, text });
    });
  }
  onMessage(callback: (message: ParakeetReply) => void): void {
    this.reply = callback;
  }
  onExit(callback: (code: number) => void): void {
    this.exit = callback;
  }
  kill(): void {
    this.killed = true;
    setTimeout(() => this.exit(0));
  }
}

let dir: string;
beforeEach(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), "coach-parakeet-"));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fsp.rm(dir, { recursive: true, force: true });
});

interface Options {
  behaviour?: ConstructorParameters<typeof FakeWorker>[1];
  installed?: boolean;
  addon?: boolean;
  /** Whisper's model on disk ("none" by default). */
  whisper?: "none" | "tiny" | "base";
  /** Why the download fails; it succeeds by default. */
  downloadError?: string;
  loadTimeoutMs?: number;
}
async function voice({ behaviour = {}, installed = true, addon = true, whisper = "none", downloadError, loadTimeoutMs = 30 }: Options = {}) {
  const workers: FakeWorker[] = [];
  const published: WhisperStatus[] = [];
  let whisperDownloads = 0;
  const parakeet = new Parakeet({
    dir: path.join(dir, "models", PARAKEET_MODEL.id),
    addonPath: addon ? "/addon/sherpa-onnx.node" : undefined,
    fork: (args) => {
      const worker = new FakeWorker(args, behaviour);
      workers.push(worker);
      return worker;
    },
    onStatus: () => input.publish(),
    isInstalled: async () => installed,
    download: async (_dir, _spec, { onProgress }) => {
      onProgress?.(40);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return downloadError ? { ok: false, error: downloadError } : { ok: true };
    },
    timeoutMs: 40,
    loadWaitMs: 40,
    loadTimeoutMs,
  });
  const bundledDir = path.join(dir, "bundled");
  const engine = path.join(bundledDir, process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli");
  await fsp.mkdir(bundledDir, { recursive: true });
  // Stands for whisper: hears the same words every time.
  await fsp.writeFile(engine, "#!/bin/sh\necho ' How long can I hold this?'\n", { mode: 0o755 });
  if (whisper !== "none") {
    const model = path.join(dir, "models", WHISPER_MODELS[whisper].file);
    await fsp.mkdir(path.dirname(model), { recursive: true });
    await fsp.writeFile(model, "");
    await fsp.truncate(model, WHISPER_MODELS[whisper].bytes);
  }
  const input = new VoiceInput({
    config: () => ({ userDataDir: dir, bundledDir }),
    packaged: true,
    broadcast: (status) => published.push(status),
    probe: async () => ({ ok: true }),
    download: async () => {
      whisperDownloads++;
      return { ok: true };
    },
    parakeet,
  });
  // Questions are asked in a race; it begins before the model is found, so that each test starts its own worker.
  input.race(true);
  await parakeet.model.refresh();
  return { input, parakeet, workers, published, whisperDownloads: () => whisperDownloads };
}

describe("Parakeet, the larger speech model", () => {
  it("answers without whisper's model, with one worker for every question", async () => {
    const { input, workers } = await voice();
    expect(await input.status()).toMatchObject({ ready: true, state: "ready" });
    expect(await input.transcribe(silentWav16k(200))).toMatchObject({ ok: true, text: "Can I attack?" });
    await input.transcribe(silentWav16k(200));
    expect(workers).toHaveLength(1);
    expect(workers[0]!.args).toEqual(["/addon/sherpa-onnx.node", path.join(dir, "models", PARAKEET_MODEL.id), "2"]);
    expect(workers[0]!.received.map((r) => r.samples.length)).toEqual([3200, 3200]);
  });

  it("reads the recorder's samples as numbers between -1 and 1", async () => {
    const { input, workers } = await voice();
    const wav = silentWav16k(100);
    new DataView(wav.buffer).setInt16(44, -16_384, true);
    await input.transcribe(wav);
    expect(workers[0]!.received[0]!.samples[0]).toBe(-0.5);
  });

  it("hears nothing in a noise", async () => {
    const { input } = await voice({ behaviour: { text: " <unk>." } });
    expect(await input.transcribe(silentWav16k(200))).toMatchObject({ ok: false, error: "No speech detected." });
  });

  it.skipIf(process.platform === "win32")("leaves a question written in another alphabet to whisper, without counting it as a failure", async () => {
    const { input, workers } = await voice({ behaviour: { text: "Μπορώ να επιτεθώ;" }, whisper: "base" });
    for (let i = 0; i < 3; i++) expect(await input.transcribe(silentWav16k(200))).toMatchObject({ ok: true, text: "How long can I hold this?" });
    expect(workers).toHaveLength(1);
    expect(workers[0]!.received).toHaveLength(3);
  });

  it("loads for a race, only when its model is there, and leaves afterwards", async () => {
    const { input, workers } = await voice();
    input.race(true);
    expect(workers).toHaveLength(1);
    input.race(false);
    expect(workers[0]!.killed).toBe(true);
    const missing = await voice({ installed: false });
    missing.input.race(true);
    expect(missing.workers).toHaveLength(0);
  });

  it("gives its memory back after a recording made outside a race", async () => {
    const { input, workers } = await voice({ behaviour: { load: 60 }, whisper: "base", loadTimeoutMs: 1000 });
    input.race(false);
    // Nobody waits on the bike: it has the time to load, and the rider reads what it will hear in a race.
    expect(await input.transcribe(silentWav16k(200))).toMatchObject({ ok: true, text: "Can I attack?" });
    expect(workers.map((worker) => worker.killed)).toEqual([true]);
    const asked = input.transcribe(silentWav16k(200));
    input.race(true);
    await asked;
    expect(workers.map((worker) => worker.killed)).toEqual([true, false]);
  });

  it("is still there for the next races when a race ends during a question", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { input, workers } = await voice({ behaviour: { answer: "silent" } });
    for (let race = 1; race <= 3; race++) {
      input.race(true);
      const asked = input.transcribe(silentWav16k(200));
      await vi.waitFor(() => expect(workers.at(-1)!.received).toHaveLength(1), { interval: 1 });
      input.race(false);
      await asked;
    }
    expect(workers).toHaveLength(3);
    expect(log).not.toHaveBeenCalled();
  });

  it("is offered once whisper is ready, and downloaded only when asked", async () => {
    const { input, published, whisperDownloads } = await voice({ installed: false, whisper: "base" });
    expect(await input.status()).toMatchObject({ ready: true, action: "upgrade", message: expect.stringContaining("672 MB") as string });
    const after = await input.download();
    expect(after.action).toBeUndefined();
    expect(after).toMatchObject({ ready: true, state: "ready" });
    await vi.waitFor(() => expect(published.some((s) => s.state === "downloading" && s.ready && s.percent === 40)).toBe(true));
    expect(whisperDownloads()).toBe(0);
  });

  it("says why its download failed, and offers it again while whisper goes on", async () => {
    const { input } = await voice({ installed: false, whisper: "base", downloadError: "encoder.int8.onnx stalled." });
    expect(await input.download()).toMatchObject({ ready: true, action: "upgrade", message: "The speech model could not be downloaded. encoder.int8.onnx stalled." });
  });

  it("leaves whisper's own steps first, and is not offered where it cannot run", async () => {
    const none = await voice({ installed: false });
    expect(await none.input.status()).toMatchObject({ ready: false, state: "needs-model", downloadMB: 60 });
    await none.input.download();
    expect(none.whisperDownloads()).toBe(1);
    const tiny = await voice({ installed: false, whisper: "tiny" });
    await tiny.input.download();
    // Whisper warms up after its download: it must not outlive the test, whose folder goes away.
    await tiny.input.warmUp();
    expect(tiny.whisperDownloads()).toBe(1);
    const unsupported = await voice({ addon: false, whisper: "base" });
    expect((await unsupported.input.status()).action).toBeUndefined();
  });

  it.skipIf(process.platform === "win32").each([
    ["cannot load", { load: "crash" }],
    ["never loads", { load: "silent" }],
    ["crashes on a question", { answer: "crash" }],
    ["never answers", { answer: "silent" }],
    ["refuses the sound", { answer: "error" }],
  ] as const)("lets whisper answer when it %s, and stops being tried after two failures", async (_, behaviour) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { input, workers } = await voice({ behaviour, whisper: "base" });
    for (let i = 0; i < 3; i++) expect(await input.transcribe(silentWav16k(200))).toMatchObject({ ok: true, text: "How long can I hold this?" });
    expect(workers).toHaveLength(2);
    expect(log).toHaveBeenCalledTimes(2);
    expect((await input.status()).action).toBeUndefined();
  });

  it.skipIf(process.platform === "win32")("lets whisper answer while the model is still loading, then takes over", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { input, parakeet, workers } = await voice({ behaviour: { load: "silent" }, whisper: "base", loadTimeoutMs: 60_000 });
    input.race(true);
    for (let i = 0; i < 3; i++) expect(await input.transcribe(silentWav16k(200))).toMatchObject({ ok: true, text: "How long can I hold this?" });
    workers[0]!.reply({ type: "ready" });
    await parakeet.start().ready;
    expect(await input.transcribe(silentWav16k(200))).toMatchObject({ ok: true, text: "Can I attack?" });
    expect(workers).toHaveLength(1);
    expect(log).not.toHaveBeenCalled();
  });

  it("waits for the model to load when whisper has none", async () => {
    const { input } = await voice({ behaviour: { load: 100 }, loadTimeoutMs: 10_000 });
    expect(await input.transcribe(silentWav16k(200))).toMatchObject({ ok: true, text: "Can I attack?" });
  });

  it("names each file once, from a pinned revision", () => {
    expect(PARAKEET_MODEL.baseUrl).toMatch(/\/resolve\/[0-9a-f]{40}\/$/);
    for (const role of ["encoder", "decoder", "joiner", "tokens"]) expect(PARAKEET_MODEL.files.filter((f) => f.name.startsWith(`${role}.`))).toHaveLength(1);
    expect(fs.existsSync(path.join(dir, "models"))).toBe(false);
  });
});
