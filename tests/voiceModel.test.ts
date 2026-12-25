import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../app/shared/i18n";
import type { NeuralModelSpec } from "../app/shared/neuralVoice";
import { downloadModel, isModelInstalled, type FetchLike } from "../app/main/voiceModel";

const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const bytes = (n: number, seed: number) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 31 + seed) % 256));

const FILES: Record<string, Buffer> = { "a.onnx": bytes(5000, 1), "b.bin": bytes(1200, 2) };
const SPEC: NeuralModelSpec = {
  id: "test-model",
  baseUrl: "https://example.invalid/model/",
  files: Object.entries(FILES).map(([name, data]) => ({ name, size: data.length, sha256: sha(data) })),
};

/** A file server: serves FILES, honours Range unless told not to, and lets a test break single requests. */
function fakeServer(options: { ignoreRange?: boolean; respond?: (name: string, call: number) => Response | undefined } = {}) {
  const calls: { name: string; range?: string }[] = [];
  const fetch: FetchLike = async (url, init) => {
    const name = url.slice(SPEC.baseUrl.length);
    const range = init?.headers?.Range;
    calls.push({ name, range });
    const override = options.respond?.(name, calls.filter((c) => c.name === name).length);
    if (override) return override;
    const data = FILES[name];
    if (!data) return new Response("missing", { status: 404 });
    const from = range && !options.ignoreRange ? Number(/bytes=(\d+)-/.exec(range)?.[1] ?? 0) : 0;
    return new Response(new Uint8Array(data.subarray(from)), { status: from > 0 ? 206 : 200 });
  };
  return { fetch, calls };
}

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "borduro-voice-"));
});
afterEach(() => {
  setLanguage("en");
  fs.rmSync(dir, { recursive: true, force: true });
});

const fast = { attempts: 3, retryDelayMs: 1 };

describe("neural voice download", () => {
  it("downloads every file, checks it, reports progress and marks the model installed", async () => {
    const server = fakeServer();
    const progress: number[] = [];
    expect(await isModelInstalled(dir, SPEC)).toBe(false);
    const result = await downloadModel(dir, SPEC, { ...fast, fetch: server.fetch, onProgress: (p) => progress.push(p) });
    expect(result).toEqual({ ok: true });
    expect(await isModelInstalled(dir, SPEC)).toBe(true);
    for (const [name, data] of Object.entries(FILES)) expect(fs.readFileSync(path.join(dir, name)).equals(data)).toBe(true);
    expect(progress.at(-1)).toBe(100);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(fs.readdirSync(dir).filter((f) => f.endsWith(".part"))).toEqual([]);
  });

  it("resumes a partial file with a range request", async () => {
    fs.writeFileSync(path.join(dir, "a.onnx.part"), FILES["a.onnx"]!.subarray(0, 2000));
    const server = fakeServer();
    expect(await downloadModel(dir, SPEC, { ...fast, fetch: server.fetch })).toEqual({ ok: true });
    expect(server.calls.find((c) => c.name === "a.onnx")?.range).toBe("bytes=2000-");
    expect(fs.readFileSync(path.join(dir, "a.onnx")).equals(FILES["a.onnx"]!)).toBe(true);
  });

  it("starts the file over when the server ignores the range", async () => {
    fs.writeFileSync(path.join(dir, "a.onnx.part"), FILES["a.onnx"]!.subarray(0, 2000));
    const server = fakeServer({ ignoreRange: true });
    expect(await downloadModel(dir, SPEC, { ...fast, fetch: server.fetch })).toEqual({ ok: true });
    expect(fs.readFileSync(path.join(dir, "a.onnx")).equals(FILES["a.onnx"]!)).toBe(true);
  });

  it("retries after a server error and after a connection cut short", async () => {
    const server = fakeServer({
      respond: (name, call) => {
        if (name === "a.onnx" && call === 1) return new Response("busy", { status: 503 });
        if (name === "b.bin" && call === 1) return new Response(new Uint8Array(FILES["b.bin"]!.subarray(0, 500)), { status: 200 });
        return undefined;
      },
    });
    expect(await downloadModel(dir, SPEC, { ...fast, fetch: server.fetch })).toEqual({ ok: true });
    // The cut file was resumed where it stopped.
    expect(server.calls.filter((c) => c.name === "b.bin").map((c) => c.range)).toEqual([undefined, "bytes=500-"]);
    expect(await isModelInstalled(dir, SPEC)).toBe(true);
  });

  it("waits for a file an antivirus holds instead of failing", async () => {
    const server = fakeServer();
    const rename = vi.spyOn(fs.promises, "rename").mockRejectedValueOnce(Object.assign(new Error("held"), { code: "EBUSY" }));
    try {
      expect(await downloadModel(dir, SPEC, { ...fast, fetch: server.fetch })).toEqual({ ok: true });
      expect(rename).toHaveBeenCalledTimes(3);
      expect(server.calls).toHaveLength(2);
    } finally {
      rename.mockRestore();
    }
  });

  it("retries on a network error", async () => {
    let failures = 0;
    const server = fakeServer();
    const flaky: FetchLike = async (url, init) => {
      if (failures++ === 0) throw new TypeError("fetch failed");
      return server.fetch(url, init);
    };
    expect(await downloadModel(dir, SPEC, { ...fast, fetch: flaky })).toEqual({ ok: true });
  });

  it("points to the connection when it is missing or keeps being cut, in the app language", async () => {
    const offline: FetchLike = async () => {
      throw new TypeError("fetch failed");
    };
    const cut: FetchLike = async () =>
      new Response(new ReadableStream({
        start: (body) => body.enqueue(new Uint8Array(100)),
        pull: (body) => body.error(new TypeError("terminated")),
      }));
    for (const fetch of [offline, cut]) {
      setLanguage("en");
      expect(await downloadModel(dir, SPEC, { ...fast, fetch })).toEqual({ ok: false, error: "Check your Internet connection." });
      setLanguage("fr");
      expect(await downloadModel(dir, SPEC, { ...fast, fetch })).toEqual({ ok: false, error: "Vérifie ta connexion Internet." });
    }
  });

  it("gives the space back when the disk is full, and says so", async () => {
    // Resumed at 2000 bytes, on a disk with no room for the rest.
    fs.writeFileSync(path.join(dir, "a.onnx.part"), FILES["a.onnx"]!.subarray(0, 2000));
    const open = fs.createWriteStream;
    const full = vi.spyOn(fs, "createWriteStream").mockImplementation((file, options) => {
      const out = open(file, options);
      out._write = (_chunk, _encoding, done) => done(Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" }));
      return out;
    });
    try {
      const result = await downloadModel(dir, SPEC, { ...fast, fetch: fakeServer().fetch });
      expect(!result.ok && result.error).toMatch(/^There is not enough space on the disk/);
      expect(fs.readdirSync(dir)).toEqual([]);
      expect(full).toHaveBeenCalledTimes(1);
    } finally {
      full.mockRestore();
    }
  });

  it("says that its folder cannot be written, and keeps the words of the system for the console", async () => {
    const file = path.join(dir, "file");
    fs.writeFileSync(file, "");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await downloadModel(file, SPEC, { ...fast, fetch: fakeServer().fetch })).toEqual({ ok: false, error: "Borduro cannot write in its data folder." });
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });

  it("refuses a damaged file: retried, then reported, and the model is not installed", async () => {
    const server = fakeServer({ respond: (name) => (name === "b.bin" ? new Response(new Uint8Array(bytes(1200, 9)), { status: 200 }) : undefined) });
    const result = await downloadModel(dir, SPEC, { ...fast, fetch: server.fetch });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(/b\.bin is damaged/);
    expect(server.calls.filter((c) => c.name === "b.bin")).toHaveLength(3);
    expect(fs.existsSync(path.join(dir, "b.bin"))).toBe(false);
    expect(await isModelInstalled(dir, SPEC)).toBe(false);
  });

  it("does not retry a refusal such as 404", async () => {
    const server = fakeServer({ respond: (name) => (name === "a.onnx" ? new Response("gone", { status: 404 }) : undefined) });
    const result = await downloadModel(dir, SPEC, { ...fast, fetch: server.fetch });
    expect(result).toEqual({ ok: false, error: "Download refused (404)." });
    expect(server.calls).toHaveLength(1);
  });

  it("refuses a file larger than announced", async () => {
    const server = fakeServer({ respond: (name) => (name === "b.bin" ? new Response(new Uint8Array(bytes(1300, 2)), { status: 200 }) : undefined) });
    const result = await downloadModel(dir, SPEC, { ...fast, fetch: server.fetch });
    expect(!result.ok && result.error).toMatch(/b\.bin is larger than expected/);
  });

  it("keeps files that are already there and valid", async () => {
    fs.writeFileSync(path.join(dir, "a.onnx"), FILES["a.onnx"]!);
    const server = fakeServer();
    expect(await downloadModel(dir, SPEC, { ...fast, fetch: server.fetch })).toEqual({ ok: true });
    expect(server.calls.map((c) => c.name)).toEqual(["b.bin"]);
  });

  it("no longer counts the model installed when a file changed size", async () => {
    await downloadModel(dir, SPEC, { ...fast, fetch: fakeServer().fetch });
    fs.writeFileSync(path.join(dir, "b.bin"), "truncated");
    expect(await isModelInstalled(dir, SPEC)).toBe(false);
  });

  it("aborts a stalled body read, resumes from the .part offset, and finishes", async () => {
    const server = fakeServer();
    const aborted: boolean[] = [];
    const calls: { name: string; range?: string }[] = [];
    const stallingFetch: FetchLike = async (url, init) => {
      const name = url.slice(SPEC.baseUrl.length);
      const range = init?.headers?.Range;
      calls.push({ name, range });
      if (name === "a.onnx" && calls.filter((c) => c.name === "a.onnx").length === 1) {
        const idx = aborted.push(false) - 1;
        init?.signal?.addEventListener("abort", () => {
          aborted[idx] = true;
        });
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(FILES["a.onnx"]!.subarray(0, 2000)));
            // Stop sending without closing the stream.
          },
        });
        return new Response(body, { status: 200 });
      }
      return server.fetch(url, init);
    };

    const result = await downloadModel(dir, SPEC, { ...fast, stallTimeoutMs: 40, fetch: stallingFetch });
    expect(result).toEqual({ ok: true });
    expect(aborted).toEqual([true]);
    expect(calls.filter((c) => c.name === "a.onnx").map((c) => c.range)).toEqual([undefined, "bytes=2000-"]);
    for (const [name, data] of Object.entries(FILES)) expect(fs.readFileSync(path.join(dir, name)).equals(data)).toBe(true);
    expect(await isModelInstalled(dir, SPEC)).toBe(true);
    expect(fs.readdirSync(dir).filter((f) => f.endsWith(".part"))).toEqual([]);
  });

  it("aborts a stalled initial response after the 30 s default timeout and retries", async () => {
    vi.useFakeTimers();
    try {
      const server = fakeServer();
      let attempts = 0;
      let firstAborted = false;
      let markStarted!: () => void;
      const started = new Promise<void>((resolve) => {
        markStarted = resolve;
      });
      const stallingFetch: FetchLike = async (url, init) => {
        if (url.endsWith("a.onnx") && attempts++ === 0) {
          init?.signal?.addEventListener("abort", () => {
            firstAborted = true;
          });
          markStarted();
          return new Promise<Response>(() => {});
        }
        return server.fetch(url, init);
      };

      const done = downloadModel(dir, SPEC, { ...fast, fetch: stallingFetch });
      await started;
      await vi.advanceTimersByTimeAsync(29_999);
      expect(firstAborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(firstAborted).toBe(true);
      await vi.advanceTimersByTimeAsync(10);
      expect(await done).toEqual({ ok: true });
      expect(await isModelInstalled(dir, SPEC)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives up after bounded attempts when the download keeps stalling", async () => {
    let calls = 0;
    const alwaysStalls: FetchLike = async () => {
      calls++;
      return new Promise<Response>(() => {});
    };
    const result = await downloadModel(dir, SPEC, { ...fast, stallTimeoutMs: 30, fetch: alwaysStalls });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(/a\.onnx stalled/);
    expect(calls).toBe(3);
    expect(await isModelInstalled(dir, SPEC)).toBe(false);
  });

  it("keeps going when chunks arrive steadily slower in total than the no-data timeout", async () => {
    const server = fakeServer();
    let calls = 0;
    const slowFetch: FetchLike = async (url, init) => {
      if (!url.endsWith("a.onnx")) return server.fetch(url, init);
      calls++;
      const data = FILES["a.onnx"]!;
      const chunks = [data.subarray(0, 1500), data.subarray(1500, 3000), data.subarray(3000, 4500), data.subarray(4500)];
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          let i = 0;
          const send = () => {
            if (i >= chunks.length) {
              controller.close();
              return;
            }
            controller.enqueue(new Uint8Array(chunks[i++]!));
            setTimeout(send, 25);
          };
          send();
        },
      });
      return new Response(body, { status: 200 });
    };
    const result = await downloadModel(dir, SPEC, { ...fast, stallTimeoutMs: 60, fetch: slowFetch });
    expect(result).toEqual({ ok: true });
    expect(calls).toBe(1);
    expect(fs.readFileSync(path.join(dir, "a.onnx")).equals(FILES["a.onnx"]!)).toBe(true);
  });

  it("fetches a file with its own url from that url and the others from baseUrl", async () => {
    const customUrl = "https://other.invalid/custom/vocoder.onnx";
    const mixed: NeuralModelSpec = {
      id: "mixed-model",
      baseUrl: "https://example.invalid/model/",
      files: [
        { name: "a.onnx", size: FILES["a.onnx"]!.length, sha256: sha(FILES["a.onnx"]!) },
        { name: "b.bin", url: customUrl, size: FILES["b.bin"]!.length, sha256: sha(FILES["b.bin"]!) },
      ],
    };
    const requested: string[] = [];
    const byUrl: Record<string, Buffer> = {
      "https://example.invalid/model/a.onnx": FILES["a.onnx"]!,
      [customUrl]: FILES["b.bin"]!,
    };
    const fetchImpl: FetchLike = async (url) => {
      requested.push(url);
      const data = byUrl[url];
      return data ? new Response(new Uint8Array(data), { status: 200 }) : new Response("missing", { status: 404 });
    };
    expect(await downloadModel(dir, mixed, { ...fast, fetch: fetchImpl })).toEqual({ ok: true });
    expect(requested).toEqual(["https://example.invalid/model/a.onnx", customUrl]);
    expect(fs.readFileSync(path.join(dir, "a.onnx")).equals(FILES["a.onnx"]!)).toBe(true);
    expect(fs.readFileSync(path.join(dir, "b.bin")).equals(FILES["b.bin"]!)).toBe(true);
    expect(await isModelInstalled(dir, mixed)).toBe(true);
  });
});

it("installs nested voice states", async () => {
  const spec = { ...SPEC, files: [{ ...SPEC.files[0]!, name: "voices/test.f16" }] };
  expect(await downloadModel(dir, spec, { fetch: async () => new Response(new Uint8Array(FILES["a.onnx"]!)) })).toEqual({ ok: true });
  expect(await isModelInstalled(dir, spec)).toBe(true);
});
