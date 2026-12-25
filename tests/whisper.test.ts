import { createHash } from "node:crypto";
import disk from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../app/shared/i18n";
import { frenchSpaces } from "../app/shared/i18n/typography";
import { VoiceInput } from "../app/main/voiceInput";
import {
  cleanWhisperOutput,
  describeWhisper,
  downloadWhisperModel,
  findWhisperBinary,
  findWhisperModel,
  removeLeftRecordings,
  resetWhisperProbes,
  resolveWhisperEngine,
  silentWav16k,
  transcribeWav,
  whisperArgs,
  whisperBinaryCandidates,
  whisperThreads,
  WHISPER_MODELS,
  type WhisperModelSpec,
  type WhisperStatus,
} from "../app/main/whisper";

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "borduro-whisper-"));
  resetWhisperProbes();
});
afterEach(async () => {
  setLanguage("en");
  await fs.rm(dir, { recursive: true, force: true });
});

async function touch(file: string, content: string | Buffer = "x") {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, { mode: 0o755 });
  return file;
}

describe("whisper-cli lookup", () => {
  it("looks at the settings path, then the bundled binary, then Homebrew, then the PATH (macOS)", () => {
    expect(whisperBinaryCandidates({ binaryPath: " /custom/whisper-cli ", bundledDir: "/app/Resources/whisper" }, "darwin", "/usr/bin:/opt/tools")).toEqual([
      "/custom/whisper-cli",
      "/app/Resources/whisper/whisper-cli",
      "/opt/homebrew/bin/whisper-cli",
      "/usr/local/bin/whisper-cli",
      "/opt/homebrew/bin/whisper-cpp",
      "/usr/bin/whisper-cli",
      "/usr/bin/whisper-cpp",
      "/opt/tools/whisper-cli",
      "/opt/tools/whisper-cpp",
    ]);
  });

  it("looks for whisper-cli.exe next to the app on Windows, without Homebrew paths", () => {
    expect(whisperBinaryCandidates({ bundledDir: "C:\\Borduro\\resources\\whisper" }, "win32", "C:\\tools;")).toEqual([
      "C:\\Borduro\\resources\\whisper\\whisper-cli.exe",
      "C:\\tools\\whisper-cli.exe",
      "C:\\tools\\whisper-cpp.exe",
    ]);
  });

  it("leaves out the relative folders of the PATH", () => {
    const found = whisperBinaryCandidates({}, "darwin", ".:bin:/usr/bin");
    expect(found.every((file) => file.startsWith("/"))).toBe(true);
    expect(whisperBinaryCandidates({}, "win32", ".;tools;C:\\tools")).toEqual(["C:\\tools\\whisper-cli.exe", "C:\\tools\\whisper-cpp.exe"]);
  });

  it.skipIf(process.platform === "win32")("prefers the bundled binary to one on the PATH, and the settings path to both", async () => {
    const bundledDir = path.join(dir, "bundled");
    const bundled = await touch(path.join(bundledDir, "whisper-cli"));
    const onPath = await touch(path.join(dir, "bin", "whisper-cli"));
    const custom = await touch(path.join(dir, "custom", "whisper-cli"));
    const previous = process.env.PATH;
    process.env.PATH = path.join(dir, "bin");
    try {
      expect(findWhisperBinary({ bundledDir })).toBe(bundled);
      expect(findWhisperBinary({ bundledDir, binaryPath: custom })).toBe(custom);
      // A settings path that no longer exists is skipped.
      expect(findWhisperBinary({ bundledDir, binaryPath: path.join(dir, "gone") })).toBe(bundled);
      await fs.rm(bundled);
      if (!(await fs.stat("/opt/homebrew/bin/whisper-cli").catch(() => undefined))) {
        expect(findWhisperBinary({ bundledDir })).toBe(onPath);
      }
    } finally {
      process.env.PATH = previous;
    }
  });

  it("falls back to the next binary when the bundled one cannot start, and reports the failure when none can", async () => {
    const bundledDir = path.join(dir, "bundled");
    const bundled = await touch(path.join(bundledDir, process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli"));
    const custom = await touch(path.join(dir, "custom-cli"));
    const tried: string[] = [];
    const engine = await resolveWhisperEngine({ bundledDir, binaryPath: custom }, async (file) => {
      tried.push(file);
      return file === custom ? { ok: false, error: "signal SIGKILL" } : { ok: true };
    });
    expect(engine).toEqual({ binaryPath: bundled });
    expect(tried).toEqual([custom, bundled]);

    resetWhisperProbes();
    const broken = await resolveWhisperEngine({ binaryPath: custom }, async () => ({ ok: false, error: "spawn EACCES" }));
    expect(broken).toEqual({ failure: { binaryPath: custom, error: "spawn EACCES" } });
  });
});

describe("speech model lookup", () => {
  it("prefers the recommended model and ignores a cut download", async () => {
    const models = path.join(dir, "models");
    await touch(path.join(models, "ggml-tiny.bin"), Buffer.alloc(10));
    expect(findWhisperModel({ userDataDir: dir })).toBeUndefined();
    await fs.truncate(path.join(models, "ggml-tiny.bin"), WHISPER_MODELS.tiny.bytes);
    expect(findWhisperModel({ userDataDir: dir })).toBe(path.join(models, "ggml-tiny.bin"));
    await touch(path.join(models, "ggml-base-q5_1.bin.1234.tmp"), Buffer.alloc(10));
    await touch(path.join(models, "ggml-base-q5_1.bin"));
    await fs.truncate(path.join(models, "ggml-base-q5_1.bin"), WHISPER_MODELS.base.bytes);
    expect(findWhisperModel({ userDataDir: dir })).toBe(path.join(models, "ggml-base-q5_1.bin"));
  });
});

describe("voice status", () => {
  const engine = { binaryPath: "/app/whisper/whisper-cli" };
  const model = "/data/models/ggml-base-q5_1.bin";
  const all = (status: WhisperStatus) => `${status.state}: ${status.message}`;

  it("says what is happening, with one fix", () => {
    expect(all(describeWhisper({ engine, modelPath: model, packaged: true }))).toBe(
      "ready: Voice questions ready. Speech stays on this computer.",
    );
    const missing = describeWhisper({ engine, packaged: true });
    expect(all(missing)).toBe("needs-model: Voice questions need a speech model (60 MB, downloaded once).");
    expect(missing.action).toBe("download");
    expect(missing.downloadMB).toBe(60);
    const downloading = describeWhisper({ engine, download: { phase: "downloading", percent: 40 }, packaged: true });
    expect(all(downloading)).toBe("downloading: Downloading the speech model, 40%.");
    expect(downloading).toMatchObject({ ready: false, percent: 40 });
    expect(downloading.action).toBeUndefined();
    expect(describeWhisper({ engine, download: { phase: "verifying", percent: 99 }, packaged: true }).message).toBe("Checking the speech model…");
    const failed = describeWhisper({ engine, download: { phase: "failed", error: "Check your Internet connection." }, packaged: true });
    expect(all(failed)).toBe(
      "download-failed: The speech model could not be downloaded. Check your Internet connection. In the meantime, ask with the buttons or the keyboard.",
    );
    expect(failed.action).toBe("retry");
    const old = describeWhisper({ engine, modelPath: "/data/models/ggml-tiny.bin", packaged: true });
    expect(old).toMatchObject({ ready: true, action: "upgrade" });
  });

  it("only asks for a manual install when the shipped engine is there but cannot start", () => {
    const missing = describeWhisper({ engine: {}, modelPath: model, packaged: true });
    expect(all(missing)).toBe("engine-missing: The speech engine is missing from this copy of Borduro. Reinstall Borduro to ask by voice.");
    expect(missing.action).toBeUndefined();
    const failure = { binaryPath: "/app/whisper/whisper-cli", error: "signal SIGKILL" };
    const failed = describeWhisper({ engine: { failure }, packaged: true, platform: "darwin" });
    expect(failed).toMatchObject({ state: "engine-failed", action: "retry" });
    expect(failed.message).toContain("(signal SIGKILL)");

    const states = [
      describeWhisper({ engine, packaged: true }),
      describeWhisper({ engine, download: { phase: "downloading", percent: 3 }, packaged: true }),
      describeWhisper({ engine, download: { phase: "failed", error: "x" }, packaged: true }),
      describeWhisper({ engine, modelPath: model, packaged: true }),
      missing,
    ];
    for (const status of states) expect(status.message).not.toMatch(/install whisper|brew/i);
    expect(failed.message).toMatch(/install whisper-cpp/);
    // No such package on Windows, where the antivirus is the usual reason.
    const onWindows = describeWhisper({ engine: { failure }, packaged: true, platform: "win32" });
    expect(onWindows.message).toMatch(/antivirus/);
    expect(onWindows.message).not.toMatch(/install whisper/);
    // The processor may already stop it there: reinstalling would change nothing.
    const old = describeWhisper({ engine: { failure: { ...failure, error: "0xC000001D" } }, packaged: true, platform: "win32" });
    expect(old).toMatchObject({ ready: false, state: "unsupported" });
    expect(old.action).toBeUndefined();
  });

  it("speaks the app language", () => {
    setLanguage("fr");
    expect(describeWhisper({ engine, download: { phase: "downloading", percent: 40 }, packaged: true }).message).toBe(
      frenchSpaces("Téléchargement du modèle vocal, 40 %."),
    );
    expect(describeWhisper({ engine, packaged: true }).message).toBe(
      frenchSpaces("Les questions à la voix ont besoin d’un modèle vocal (60 Mo, téléchargé une seule fois)."),
    );
  });
});

describe("whisper-cli arguments", () => {
  it("fixes the language, drops timestamps and uses half the cores (2 to 8)", () => {
    expect(whisperArgs("/m.bin", "/q.wav", "fr", 6)).toEqual(["-m", "/m.bin", "-l", "fr", "-t", "6", "-nt", "-np", "-f", "/q.wav"]);
    expect([whisperThreads(1), whisperThreads(4), whisperThreads(12), whisperThreads(32)]).toEqual([2, 2, 6, 8]);
  });

  it("treats punctuation alone as silence", () => {
    expect(cleanWhisperOutput("\n ...")).toBe("");
    expect(cleanWhisperOutput(" *bruit de la pause*")).toBe("");
    for (const breath of ["Oh", "Hmm.", "Euh...", "Ah !", "Mm"]) expect(cleanWhisperOutput(breath)).toBe("");
    for (const question of ["Go ?", "Hum, je tiens ?", "Oh, can I attack?"]) expect(cleanWhisperOutput(question)).toBe(question);
    expect(cleanWhisperOutput("*clap* *clap* J'attaque ?")).toBe("J'attaque ?");
    expect(cleanWhisperOutput("Je suis à 175<unk>, c'est trop.")).toBe("Je suis à 175 , c'est trop.");
    expect(cleanWhisperOutput(" Est-ce que je peux attaquer ?")).toBe("Est-ce que je peux attaquer ?");
  });

  it("builds a valid silent WAV for the warm-up", () => {
    const wav = silentWav16k(500);
    expect(wav.byteLength).toBe(44 + 8000 * 2);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe("RIFF");
    expect(new DataView(wav.buffer).getUint32(24, true)).toBe(16_000);
  });
});

describe("recordings", () => {
  it("removes at launch those an interrupted transcription left, and nothing else", async () => {
    await touch(path.join(dir, "coach-voice-1234.wav"));
    const others = ["holiday.wav", "coach-voice.txt"];
    for (const name of others) await touch(path.join(dir, name));
    await removeLeftRecordings(dir);
    expect((await fs.readdir(dir)).sort()).toEqual([...others].sort());
    await expect(removeLeftRecordings(path.join(dir, "missing"))).resolves.toBeUndefined();
  });
});

describe("speech model download", () => {
  const payload = Buffer.from("fake ggml model ".repeat(4096));
  const sha256 = createHash("sha256").update(payload).digest("hex");

  async function serve(handler: (n: number, res: http.ServerResponse) => void) {
    let requests = 0;
    const server = http.createServer((_req, res) => handler(++requests, res));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/ggml-base-q5_1.bin`;
    return { url, requests: () => requests, close: () => new Promise((resolve) => server.close(resolve)) };
  }
  const spec = (url: string, hash = sha256): WhisperModelSpec => ({ id: "base", file: "ggml-base-q5_1.bin", url, sha256: hash, bytes: payload.length });
  const fast = { retryDelayMs: 1, stallMs: 2000 };

  it("checks the SHA-256 and moves the file into place", async () => {
    const server = await serve((_n, res) => {
      res.setHeader("content-length", payload.length);
      res.end(payload);
    });
    try {
      const progress: number[] = [];
      const res = await downloadWhisperModel(dir, spec(server.url), { ...fast, onProgress: (s) => progress.push(s.percent) });
      expect(res).toEqual({ ok: true, modelPath: path.join(dir, "models", "ggml-base-q5_1.bin") });
      expect(await fs.readFile(res.modelPath!)).toEqual(payload);
      expect(progress.at(-1)).toBe(100);
      expect(await fs.readdir(path.join(dir, "models"))).toEqual(["ggml-base-q5_1.bin"]);
    } finally {
      await server.close();
    }
  });

  it("stops at once when the file is larger than expected", async () => {
    const server = await serve((_n, res) => res.end(Buffer.concat([payload, Buffer.from("more")])));
    try {
      expect(await downloadWhisperModel(dir, spec(server.url), fast)).toEqual({ ok: false, error: "ggml-base-q5_1.bin is larger than expected." });
      expect(server.requests()).toBe(1);
      expect(await fs.readdir(path.join(dir, "models"))).toEqual([]);
    } finally {
      await server.close();
    }
  });

  it("rejects a damaged file after retrying, and leaves nothing behind", async () => {
    const server = await serve((_n, res) => res.end(payload));
    try {
      const res = await downloadWhisperModel(dir, spec(server.url, "0".repeat(64)), { ...fast, attempts: 3 });
      expect(res).toEqual({ ok: false, error: "The file arrived damaged." });
      expect(server.requests()).toBe(3);
      expect(await fs.readdir(path.join(dir, "models"))).toEqual([]);
    } finally {
      await server.close();
    }
  });

  it("retries a server error but not a missing file", async () => {
    const flaky = await serve((n, res) => {
      if (n === 1) {
        res.statusCode = 503;
        res.end();
      } else res.end(payload);
    });
    try {
      expect((await downloadWhisperModel(dir, spec(flaky.url), fast)).ok).toBe(true);
      expect(flaky.requests()).toBe(2);
    } finally {
      await flaky.close();
    }
    const gone = await serve((_n, res) => {
      res.statusCode = 404;
      res.end();
    });
    try {
      expect(await downloadWhisperModel(path.join(dir, "other"), spec(gone.url), fast)).toEqual({ ok: false, error: "Download refused (404)." });
      expect(gone.requests()).toBe(1);
    } finally {
      await gone.close();
    }
  });

  it("says that the disk is full, or that its folder cannot be written, not the words of the system", async () => {
    const options = { ...fast, fetchImpl: async () => new Response(new Uint8Array(payload)) };
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const full = vi.spyOn(disk, "createWriteStream").mockImplementation(
      () => new Writable({ write: (_data, _encoding, done) => done(Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" })) }) as disk.WriteStream,
    );
    try {
      expect(await downloadWhisperModel(dir, WHISPER_MODELS.base, options)).toEqual({
        ok: false,
        error: "There is not enough space on the disk: the model takes 60 MB.",
      });
      expect(full).toHaveBeenCalledTimes(1);
      const file = await touch(path.join(dir, "file"));
      expect(await downloadWhisperModel(file, WHISPER_MODELS.base, options)).toEqual({ ok: false, error: "Borduro cannot write in its data folder." });
      expect(log).toHaveBeenCalledTimes(1);
    } finally {
      full.mockRestore();
      log.mockRestore();
    }
  });
});

describe("a model file held by an antivirus", () => {
  it("is moved into place as soon as it is free, without a second download", async () => {
    const payload = Buffer.from("fake ggml model");
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array(payload)));
    const rename = vi.spyOn(fs, "rename").mockRejectedValueOnce(Object.assign(new Error("held"), { code: "EPERM" }));
    try {
      const spec: WhisperModelSpec = {
        id: "base",
        file: "ggml-base-q5_1.bin",
        url: "https://example.invalid/model",
        sha256: createHash("sha256").update(payload).digest("hex"),
        bytes: payload.length,
      };
      expect((await downloadWhisperModel(dir, spec, { fetchImpl })).ok).toBe(true);
      expect(rename).toHaveBeenCalledTimes(2);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      rename.mockRestore();
    }
  });
});

describe("voice input in the main process", () => {
  it("never downloads the model unasked: a voice question gives its size; asked twice, it downloads once and publishes the progress", async () => {
    const bundledDir = path.join(dir, "bundled");
    await touch(path.join(bundledDir, process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli"));
    const published: WhisperStatus[] = [];
    let downloads = 0;
    const voice = new VoiceInput({
      config: () => ({ userDataDir: dir, bundledDir }),
      packaged: true,
      broadcast: (s) => published.push(s),
      probe: async () => ({ ok: true }),
      download: async (_dir, _spec, options) => {
        downloads++;
        options?.onProgress?.({ phase: "downloading", percent: 40 });
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { ok: false, error: "Check your Internet connection." };
      },
    });
    const first = await voice.transcribe(silentWav16k());
    expect(first).toMatchObject({
      ok: false,
      error: "Voice questions need a speech model (60 MB, downloaded once). Download it in Settings.",
    });
    expect(downloads).toBe(0);
    const joined = voice.download();
    expect(await voice.download()).toBe(await joined);
    expect(downloads).toBe(1);
    expect((await voice.status()).state).toBe("download-failed");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(published.map((s) => s.state)).toContain("downloading");
    expect(published.some((s) => s.percent === 40)).toBe(true);

    // The rider chooses French: why it failed was told in English.
    setLanguage("fr");
    voice.forgetFailures();
    expect((await voice.status()).message).toMatch(/^Les questions à la voix ont besoin d’un modèle vocal/);
  });

  it.skipIf(process.platform === "win32")("says that the processor is too old, in the answer then in the status, once the engine was stopped by it", async () => {
    const bundledDir = path.join(dir, "bundled");
    // As whisper-cli on a processor without AVX2: it prints its usage, and dies on a question.
    await touch(path.join(bundledDir, "whisper-cli"), '#!/bin/sh\n[ "$1" = -h ] && echo "usage:" && exit 0\nkill -ILL $$\n');
    await touch(path.join(dir, "models", "ggml-base-q5_1.bin"), Buffer.alloc(WHISPER_MODELS.base.bytes));
    const published: WhisperStatus[] = [];
    const voice = new VoiceInput({ config: () => ({ userDataDir: dir, bundledDir }), packaged: true, broadcast: (s) => published.push(s) });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect((await voice.status()).state).toBe("ready");
      const answer = await voice.transcribe(silentWav16k(100));
      expect(answer).toMatchObject({ ok: false, unsupported: true });
      expect(answer.error).toMatch(/processor is too old/);
      expect(await voice.status()).toMatchObject({ ready: false, state: "unsupported", message: answer.error });
      await vi.waitFor(() => expect(published.at(-1)?.state).toBe("unsupported"));
      // Not asked again.
      expect((await voice.transcribe(silentWav16k(100))).error).toBe(answer.error);
      expect(log).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
    }
  });

  it.skipIf(process.platform === "win32")("puts a question ahead of a busy game on Windows only", async () => {
    const binaryPath = await touch(path.join(dir, "whisper-cli"), "#!/bin/sh\necho 'how many watts'\n");
    const modelPath = await touch(path.join(dir, "model.bin"));
    const setPriority = vi.spyOn(os, "setPriority").mockReturnValue(undefined);
    const system = vi.spyOn(process, "platform", "get");
    try {
      for (const [platform, times] of [["darwin", 0], ["win32", 1]] as const) {
        system.mockReturnValue(platform);
        expect((await transcribeWav(silentWav16k(100), { userDataDir: dir, binaryPath, modelPath })).text).toBe("how many watts");
        expect(setPriority).toHaveBeenCalledTimes(times);
      }
      expect(setPriority).toHaveBeenCalledWith(expect.any(Number), os.constants.priority.PRIORITY_ABOVE_NORMAL);
    } finally {
      setPriority.mockRestore();
      system.mockRestore();
    }
  });

  it.skipIf(process.platform === "win32")("returns a short translated error and logs whisper details", async () => {
    const binaryPath = await touch(
      path.join(dir, "whisper-cli"),
      '#!/bin/sh\necho "fatal: broken metal shader" >&2\nexit 1\n',
    );
    const modelPath = await touch(path.join(dir, "models", "ggml-base-q5_1.bin"), Buffer.alloc(WHISPER_MODELS.base.bytes));
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const en = await transcribeWav(silentWav16k(100), { userDataDir: dir, binaryPath, modelPath });
      expect(en.ok).toBe(false);
      expect(en.error).toBe("Speech recognition failed.");
      expect(en.error).not.toContain("Command failed");
      expect(en.error).not.toContain(binaryPath);
      expect(en.error).not.toContain("broken metal shader");
      expect(log).toHaveBeenCalledTimes(1);
      expect(String(log.mock.calls[0]?.[1])).toContain("broken metal shader");

      setLanguage("fr");
      const fr = await transcribeWav(silentWav16k(100), { userDataDir: dir, binaryPath, modelPath });
      expect(fr.ok).toBe(false);
      expect(fr.error).toBe("La reconnaissance vocale a échoué.");
    } finally {
      log.mockRestore();
    }
  });
});
