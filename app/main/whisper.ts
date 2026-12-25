import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { finished } from "node:stream/promises";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { getLanguage, t, type Language } from "../shared/i18n";
import { fileProblem } from "./fileProblem";
import { MODEL_RENAME_WAITS_MS, renameWithRetry } from "./raceJournal";

const execFileAsync = promisify(execFile);

/**
 * Local speech recognition with whisper.cpp (no audio is sent over the Internet).
 * Swappable interface: another local engine can replace it without touching the rest of the app.
 *
 * The engine (whisper-cli) ships inside the app, built by scripts/whisper/build.mjs; the speech model is
 * downloaded once into userData/models and checked against its SHA-256.
 */
export interface TranscribeResult {
  ok: boolean;
  text?: string;
  error?: string;
  /** The processor cannot run the engine: asking again is useless. */
  unsupported?: true;
  ms: number;
}

/**
 * What the rider can do about the current state, as one button: download the model, try again after a
 * failure, or replace an older, less accurate model.
 */
export type WhisperAction = "download" | "retry" | "upgrade";

export type WhisperState = "ready" | "downloading" | "needs-model" | "download-failed" | "engine-missing" | "engine-failed" | "unsupported";

export interface WhisperStatus {
  ready: boolean;
  state: WhisperState;
  message: string;
  /** Download progress, 0 to 100, while the model downloads. */
  percent?: number;
  action?: WhisperAction;
  /** Size of the speech model in megabytes, while `action` is "download". */
  downloadMB?: number;
  binaryPath?: string;
  modelPath?: string;
}

export interface WhisperConfig {
  binaryPath?: string;
  modelPath?: string;
  userDataDir: string;
  /** Folder of the whisper-cli shipped with the app (<resources>/whisper once packaged). */
  bundledDir?: string;
  /** Spoken language (the app language by default). The models are multilingual. */
  language?: Language;
  /** CPU threads for whisper.cpp (see whisperThreads). */
  threads?: number;
}

export interface WhisperModelSpec {
  id: "base" | "tiny";
  file: string;
  url: string;
  sha256: string;
  bytes: number;
}

/** Hugging Face revision of ggerganov/whisper.cpp the models are pinned to, so the checksums never drift. */
const MODEL_REVISION = "5359861c739e955e79d9a303bcbc70fb988958b1";
const modelUrl = (file: string) => `https://huggingface.co/ggerganov/whisper.cpp/resolve/${MODEL_REVISION}/${file}`;

/**
 * "base" quantized to 5 bits is the default: on French and English cycling questions it understands far more
 * than "tiny" (it hears "kilomètres" where tiny writes "qu'il en mettre"), for a smaller download (60 MB against 78 MB) and about the same
 * time (see docs/DEPLOYMENT.md for the measurements). "tiny" stays known so an older download keeps working.
 */
export const WHISPER_MODELS: Readonly<Record<WhisperModelSpec["id"], WhisperModelSpec>> = {
  base: {
    id: "base",
    file: "ggml-base-q5_1.bin",
    url: modelUrl("ggml-base-q5_1.bin"),
    sha256: "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898",
    bytes: 59_707_625,
  },
  tiny: {
    id: "tiny",
    file: "ggml-tiny.bin",
    url: modelUrl("ggml-tiny.bin"),
    sha256: "be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21",
    bytes: 77_691_713,
  },
};

export const RECOMMENDED_MODEL = WHISPER_MODELS.base;

/** Model files by preference: the recommended one first, then the others still found on disk. */
const MODEL_PREFERENCE = ["ggml-base-q5_1.bin", "ggml-base.bin", "ggml-small-q5_1.bin", "ggml-tiny-q5_1.bin", "ggml-tiny.bin"];
const KNOWN_SIZES = new Map(Object.values(WHISPER_MODELS).map((m) => [m.file, m.bytes]));

/**
 * Half the logical cores, between 2 and 8: measured on whisper.cpp, more threads than that fight the game
 * for the CPU and end up slower. With Metal (Apple Silicon) the thread count barely matters.
 */
export function whisperThreads(logicalCores = os.availableParallelism()): number {
  return Math.min(8, Math.max(2, Math.floor(logicalCores / 2)));
}

function isFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Where whisper-cli is looked for, in order: the path set in the settings, the binary shipped with the app,
 * then a whisper.cpp installed on the computer (Homebrew, then the PATH). The bundled one comes before any
 * installed copy, so every rider runs the same tested version.
 */
export function whisperBinaryCandidates(
  config: Pick<WhisperConfig, "binaryPath" | "bundledDir">,
  platform: NodeJS.Platform = process.platform,
  pathEnv: string = process.env.PATH ?? "",
): string[] {
  const isWin = platform === "win32";
  const exe = isWin ? ".exe" : "";
  const join = isWin ? path.win32.join : path.posix.join;
  const candidates: string[] = [];
  if (config.binaryPath?.trim()) candidates.push(config.binaryPath.trim());
  if (config.bundledDir) candidates.push(join(config.bundledDir, `whisper-cli${exe}`));
  if (!isWin) candidates.push("/opt/homebrew/bin/whisper-cli", "/usr/local/bin/whisper-cli", "/opt/homebrew/bin/whisper-cpp");
  // A relative folder of the PATH would mean the one the app was started from.
  const isAbsolute = isWin ? path.win32.isAbsolute : path.posix.isAbsolute;
  for (const dir of pathEnv.split(isWin ? ";" : ":").filter(isAbsolute)) {
    candidates.push(join(dir, `whisper-cli${exe}`), join(dir, `whisper-cpp${exe}`));
  }
  return [...new Set(candidates)];
}

export function findWhisperBinary(config: Pick<WhisperConfig, "binaryPath" | "bundledDir">): string | undefined {
  return whisperBinaryCandidates(config).find(isFile);
}

/** A model file that looks whole: a known model must have its exact size (a cut download is ignored). */
function usableModel(file: string): boolean {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return false;
    const expected = KNOWN_SIZES.get(path.basename(file));
    return expected === undefined ? stat.size > 1_000_000 : stat.size === expected;
  } catch {
    return false;
  }
}

export function findWhisperModel(config: Pick<WhisperConfig, "modelPath" | "userDataDir" | "bundledDir">): string | undefined {
  if (config.modelPath?.trim() && isFile(config.modelPath.trim())) return config.modelPath.trim();
  const searchDirs = [path.join(config.userDataDir, "models"), ...(config.bundledDir ? [config.bundledDir] : [])];
  for (const dir of searchDirs) {
    for (const name of MODEL_PREFERENCE) {
      const full = path.join(dir, name);
      if (usableModel(full)) return full;
    }
    try {
      const other = fs.readdirSync(dir).find((f) => f.endsWith(".bin") && usableModel(path.join(dir, f)));
      if (other) return path.join(dir, other);
    } catch {
      // No such folder.
    }
  }
  return undefined;
}

/** Windows reports a crash as a large exit code, only known by its hexadecimal form (0xC0000135: a DLL is missing). */
const exitCodeText = (code: unknown) => (typeof code === "number" && code > 0xffff ? `0x${code.toString(16).toUpperCase()}` : String(code));

/** Why a program stopped: a signal (macOS, Linux) or an exit code. */
const stopText = (err: { code?: unknown; signal?: unknown; message?: unknown }) =>
  err.signal ? `signal ${String(err.signal)}` : exitCodeText(err.code ?? err.message ?? err);

/**
 * whisper-cli needs AVX2 on x64. An older processor stops it at the first such instruction, which is during a question:
 * the "-h" of the probe may well pass. Windows gives this exit code, macOS and Linux this signal.
 */
const OLD_PROCESSOR = new Set(["0xC000001D", "signal SIGILL"]);

export type BinaryProbe = (file: string) => Promise<{ ok: boolean; error?: string }>;

/** Starts whisper-cli with -h: it must print its usage. Catches a damaged, unsigned or wrong-architecture binary. */
export const probeWhisperBinary: BinaryProbe = async (file) => {
  try {
    const { stdout, stderr } = await execFileAsync(file, ["-h"], { timeout: 10_000, windowsHide: true, maxBuffer: 256 * 1024 });
    return /usage:/i.test(`${stdout}${stderr}`) ? { ok: true } : { ok: false, error: t("unexpected answer") };
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; signal?: string; code?: string | number; message?: string };
    // Some builds print the usage and exit with a non-zero code.
    if (/usage:/i.test(`${err.stdout ?? ""}${err.stderr ?? ""}`)) return { ok: true };
    return { ok: false, error: stopText(err) };
  }
};

const probeCache = new Map<string, { ok: boolean; error?: string }>();

/** Forgets the probe results, so a binary that failed (or was replaced) is checked again. */
export function resetWhisperProbes(): void {
  probeCache.clear();
}

async function cachedProbe(file: string, probe: BinaryProbe) {
  let key = file;
  try {
    const stat = fs.statSync(file);
    key = `${file}:${stat.size}:${stat.mtimeMs}`;
  } catch {
    // Checked by the caller.
  }
  const known = probeCache.get(key);
  if (known) return known;
  const result = await probe(file);
  probeCache.set(key, result);
  return result;
}

export interface WhisperEngine {
  binaryPath?: string;
  /** The first binary found that could not start, when none could. */
  failure?: { binaryPath: string; error: string };
}

/** The first whisper-cli that exists and starts; a broken bundled binary falls back to an installed one. */
export async function resolveWhisperEngine(
  config: Pick<WhisperConfig, "binaryPath" | "bundledDir">,
  probe: BinaryProbe = probeWhisperBinary,
): Promise<WhisperEngine> {
  let failure: WhisperEngine["failure"];
  for (const candidate of whisperBinaryCandidates(config)) {
    if (!isFile(candidate)) continue;
    const result = await cachedProbe(candidate, probe);
    if (result.ok) return { binaryPath: candidate };
    failure ??= { binaryPath: candidate, error: result.error ?? "?" };
  }
  return { failure };
}

export type ModelDownloadState =
  | { phase: "downloading" | "verifying"; percent: number }
  | { phase: "failed"; error: string };

export interface WhisperFacts {
  engine: WhisperEngine;
  modelPath?: string;
  download?: ModelDownloadState;
  /** Packaged app: a missing engine means a damaged installation, not a missing build step. */
  packaged: boolean;
  /** The engine ran and the processor could not follow. */
  unsupported?: boolean;
  /** This computer's system by default. */
  platform?: NodeJS.Platform;
}

const oldProcessor = () => t("This computer's processor is too old for voice questions (it has no AVX2). Ask with the buttons or the keyboard.");

/** "57 MB" / "57 Mo". */
export const modelSize = (spec: WhisperModelSpec = RECOMMENDED_MODEL) => t("{n} MB", { n: modelMegabytes(spec) });
const modelMegabytes = (spec: WhisperModelSpec) => Math.round(spec.bytes / 1_000_000);

/**
 * The status shown to the rider: what is happening, and at most one button to fix it. Installing something
 * by hand is only suggested when the engine shipped with the app is there but cannot start.
 */
export function describeWhisper(facts: WhisperFacts): WhisperStatus {
  const { engine, modelPath, download } = facts;
  const paths = { binaryPath: engine.binaryPath, modelPath };
  if (facts.unsupported || OLD_PROCESSOR.has(engine.failure?.error ?? "")) return { ready: false, state: "unsupported", ...paths, message: oldProcessor() };
  if (!engine.binaryPath) {
    if (engine.failure) {
      return {
        ready: false,
        state: "engine-failed",
        action: "retry",
        ...paths,
        message:
          (facts.platform ?? process.platform) === "win32"
            ? t("The speech engine could not start ({error}). Reinstall Borduro; if it still fails, check that your antivirus does not block whisper-cli.exe.", {
                error: engine.failure.error,
              })
            : t("The speech engine could not start ({error}). Reinstall Borduro; if it still fails, install whisper-cpp.", {
                error: engine.failure.error,
              }),
      };
    }
    return {
      ready: false,
      state: "engine-missing",
      ...paths,
      message: facts.packaged
        ? t("The speech engine is missing from this copy of Borduro. Reinstall Borduro to ask by voice.")
        : t("Speech engine not built yet: run npm run whisper:build, or install whisper-cpp."),
    };
  }
  if (download && download.phase !== "failed") {
    return {
      ready: Boolean(modelPath),
      state: "downloading",
      percent: download.percent,
      ...paths,
      message:
        download.phase === "verifying"
          ? t("Checking the speech model…")
          : t("Downloading the speech model, {percent}%.", { percent: download.percent }),
    };
  }
  if (!modelPath) {
    if (download?.phase === "failed") {
      return {
        ready: false,
        state: "download-failed",
        action: "retry",
        ...paths,
        message: t("The speech model could not be downloaded: {error}.", { error: download.error.replace(/\.$/, "") }),
      };
    }
    return {
      ready: false,
      state: "needs-model",
      action: "download",
      downloadMB: modelMegabytes(RECOMMENDED_MODEL),
      ...paths,
      message: t("Voice questions need a speech model ({size}, downloaded once).", { size: modelSize() }),
    };
  }
  if (path.basename(modelPath) === "ggml-tiny.bin" && download?.phase !== "failed") {
    return {
      ready: true,
      state: "ready",
      action: "upgrade",
      ...paths,
      message: t("Voice questions ready. A more accurate speech model is available ({size}).", { size: modelSize() }),
    };
  }
  return { ready: true, state: "ready", ...paths, message: t("Voice questions ready. Speech stays on this computer.") };
}

/** Status from the files on disk alone (no probe); used when no status was computed beforehand. */
export function getWhisperStatus(config: WhisperConfig, packaged = false): WhisperStatus {
  const binaryPath = findWhisperBinary(config);
  return describeWhisper({ engine: { binaryPath }, modelPath: findWhisperModel(config), packaged });
}

const BREATH = /^(?:[aeo]h+|oo+h+|ouh+|e?uh+|um+|h?m+)[^\p{L}\p{N}]*$/iu;

/** Cleans up what a recogniser wrote: timestamps, unknown signs, and the noises it names, "[Music]", "(rires)" or "*bruit de la pause*". */
export function cleanWhisperOutput(raw: string): string {
  const text = raw
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\*[^*]*\*/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // "..." or "-" alone is what whisper writes for silence, "Oh" what a breath sounds like.
  return /[\p{L}\p{N}]/u.test(text) && !BREATH.test(text) ? text : "";
}

/**
 * The whisper-cli arguments, tuned for a short question: language fixed to the app's (no detection pass),
 * no timestamps, no progress prints. Beam search stays on (whisper.cpp's default of 5): greedy decoding was
 * 5 to 10 % faster but misheard more French questions.
 */
export function whisperArgs(modelPath: string, wavFile: string, language: Language, threads: number): string[] {
  return ["-m", modelPath, "-l", language, "-t", String(threads), "-nt", "-np", "-f", wavFile];
}

/**
 * Windows shares a busy processor in turns, and the threads of whisper.cpp wait for each other at every step: with six
 * programs busy on 4 cores a question took 13 s, and 3 s once ahead of them. They keep the other half of the cores.
 */
function hurry(pid: number | undefined): void {
  if (process.platform !== "win32" || pid === undefined) return;
  try {
    os.setPriority(pid, os.constants.priority.PRIORITY_ABOVE_NORMAL);
  } catch {
    // Already finished, or refused: it runs as any other program.
  }
}

const RECORDING_PREFIX = "coach-voice-";

/** Removes the recordings left behind when the app was stopped during a transcription. */
export async function removeLeftRecordings(dir = os.tmpdir()): Promise<void> {
  const names = await fsp.readdir(dir).catch(() => []);
  const left = names.filter((name) => name.startsWith(RECORDING_PREFIX) && name.endsWith(".wav"));
  await Promise.all(left.map((name) => fsp.rm(path.join(dir, name), { force: true }).catch(() => undefined)));
}

export async function transcribeWav(wav: Uint8Array, config: WhisperConfig): Promise<TranscribeResult> {
  const started = Date.now();
  if (wav.byteLength < 100) {
    return { ok: false, error: t("Recording too short."), ms: Date.now() - started };
  }
  const status = getWhisperStatus(config);
  if (!status.ready || !status.binaryPath || !status.modelPath) {
    return { ok: false, error: status.message, ms: Date.now() - started };
  }

  const tmpFile = path.join(os.tmpdir(), `${RECORDING_PREFIX}${randomUUID()}.wav`);
  try {
    // The rider's voice: readable by this user only, for the second it exists.
    await fsp.writeFile(tmpFile, wav, { mode: 0o600 });
    const running = execFileAsync(
      status.binaryPath,
      whisperArgs(status.modelPath, tmpFile, config.language ?? getLanguage(), config.threads ?? whisperThreads()),
      // The first run on a new Mac compiles the Metal shaders (about 4 s on an M5 Pro); later runs take 0.2 s.
      { timeout: 30_000, windowsHide: true, maxBuffer: 512 * 1024 },
    );
    hurry(running.child.pid);
    const { stdout } = await running;
    const text = cleanWhisperOutput(stdout);
    if (!text) return { ok: false, error: t("No speech detected."), ms: Date.now() - started };
    return { ok: true, text, ms: Date.now() - started };
  } catch (e) {
    console.error("Whisper failed:", e);
    const err = e as { killed?: boolean; code?: string | number; signal?: string };
    if (OLD_PROCESSOR.has(stopText(err))) return { ok: false, unsupported: true, error: oldProcessor(), ms: Date.now() - started };
    const error =
      err.killed && err.code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
        ? t("Speech recognition took too long.")
        : t("Speech recognition failed.");
    return { ok: false, error, ms: Date.now() - started };
  } finally {
    // Windows: an antivirus reading the recording would leave it there without the retries (only done when recursive).
    await fsp.rm(tmpFile, { force: true, recursive: true, maxRetries: 5 }).catch(() => undefined);
  }
}

/** One second of silence as 16 kHz mono WAV, to warm whisper.cpp up (file cache, Metal shaders). */
export function silentWav16k(ms = 1000): Uint8Array {
  const samples = Math.round((16_000 * ms) / 1000);
  const buf = new Uint8Array(44 + samples * 2);
  const view = new DataView(buf.buffer);
  const ascii = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples * 2, true);
  return buf;
}

class DownloadError extends Error {
  constructor(
    message: string,
    readonly retry: boolean,
  ) {
    super(message);
  }
}

export interface DownloadOptions {
  onProgress?: (state: Extract<ModelDownloadState, { percent: number }>) => void;
  /** Attempts before giving up (network errors, server errors and damaged files are retried). */
  attempts?: number;
  retryDelayMs?: number;
  /** Abort an attempt that receives nothing for this long. */
  stallMs?: number;
  fetchImpl?: typeof fetch;
}

async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** Waits until the file accepts more data, or closed after an error (never rejects). */
function drained(file: fs.WriteStream): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      file.off("drain", done);
      file.off("close", done);
      resolve();
    };
    file.on("drain", done);
    file.on("close", done);
  });
}

async function downloadOnce(spec: WhisperModelSpec, tmp: string, options: Required<Omit<DownloadOptions, "onProgress">> & DownloadOptions) {
  const controller = new AbortController();
  let stall: ReturnType<typeof setTimeout> | undefined;
  const armStall = () => {
    clearTimeout(stall);
    stall = setTimeout(() => controller.abort(), options.stallMs);
  };
  armStall();
  const file = fs.createWriteStream(tmp);
  let writeError: Error | undefined;
  file.on("error", (e) => {
    writeError = e;
    controller.abort();
  });
  // A full or read-only disk cannot be fixed by retrying; a stalled or cut connection can.
  const failure = () =>
    writeError
      ? new DownloadError(fileProblem(writeError) ?? t("unknown error"), false)
      : new DownloadError(controller.signal.aborted ? t("the download stalled") : t("check your Internet connection"), true);
  try {
    let res: Response;
    try {
      res = await options.fetchImpl(spec.url, { redirect: "follow", signal: controller.signal });
    } catch {
      throw failure();
    }
    if (!res.ok || !res.body) {
      const retry = res.status >= 500 || res.status === 408 || res.status === 429;
      throw new DownloadError(t("the server answered {status}", { status: res.status }), retry);
    }
    const total = Number(res.headers.get("content-length")) || spec.bytes;
    let received = 0;
    let shown = -1;
    const reader = res.body.getReader();
    try {
      while (true) {
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = await reader.read();
        } catch {
          throw failure();
        }
        if (chunk.done) break;
        armStall();
        received += chunk.value.byteLength;
        if (received > spec.bytes) throw new DownloadError(t("{file} is larger than expected.", { file: spec.file }), false);
        if (writeError) break;
        if (!file.write(chunk.value)) await drained(file);
        const percent = Math.min(99, Math.floor((received / total) * 100));
        if (percent !== shown) {
          shown = percent;
          options.onProgress?.({ phase: "downloading", percent });
        }
      }
    } finally {
      // Stops the transfer when leaving early; a no-op once the body is fully read.
      void reader.cancel().catch(() => undefined);
    }
  } finally {
    clearTimeout(stall);
    file.end();
    await finished(file).catch(() => undefined);
  }
  if (writeError) throw failure();
  options.onProgress?.({ phase: "verifying", percent: 99 });
  const size = (await fsp.stat(tmp)).size;
  if (size !== spec.bytes || (await sha256File(tmp)) !== spec.sha256) {
    throw new DownloadError(t("the file arrived damaged"), true);
  }
}

/**
 * Downloads a model into userData/models: retried on failure, checked against its size and SHA-256, and
 * renamed into place only once whole, so a half-downloaded file is never used.
 */
export async function downloadWhisperModel(
  userDataDir: string,
  spec: WhisperModelSpec = RECOMMENDED_MODEL,
  options: DownloadOptions = {},
): Promise<{ ok: boolean; modelPath?: string; error?: string }> {
  const opts = { attempts: 3, retryDelayMs: 2000, stallMs: 30_000, fetchImpl: fetch, ...options };
  const modelsDir = path.join(userDataDir, "models");
  const target = path.join(modelsDir, spec.file);
  let error = "";
  try {
    await fsp.mkdir(modelsDir, { recursive: true });
    // Leftovers of an interrupted download.
    for (const name of await fsp.readdir(modelsDir)) {
      if (name.startsWith(`${spec.file}.`) && name.endsWith(".tmp")) await fsp.rm(path.join(modelsDir, name), { force: true });
    }
  } catch (e) {
    return { ok: false, error: fileProblem(e) ?? t("unknown error") };
  }
  for (let attempt = 1; attempt <= opts.attempts; attempt++) {
    const tmp = `${target}.${randomUUID()}.tmp`;
    try {
      await downloadOnce(spec, tmp, opts);
      await renameWithRetry(tmp, target, MODEL_RENAME_WAITS_MS);
      opts.onProgress?.({ phase: "verifying", percent: 100 });
      return { ok: true, modelPath: target };
    } catch (e) {
      await fsp.rm(tmp, { force: true }).catch(() => undefined);
      error = e instanceof DownloadError ? e.message : (fileProblem(e) ?? t("unknown error"));
      if (e instanceof DownloadError && !e.retry) break;
      if (attempt < opts.attempts) await new Promise((resolve) => setTimeout(resolve, opts.retryDelayMs * attempt));
    }
  }
  return { ok: false, error };
}
