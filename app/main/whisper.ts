import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { getLanguage, t, type Language } from "../shared/i18n";

const execFileAsync = promisify(execFile);

/**
 * Local speech recognition with whisper.cpp (no audio is sent over the Internet).
 * Swappable interface: another local engine can replace it without touching the rest of the app.
 */
export interface TranscribeResult {
  ok: boolean;
  text?: string;
  error?: string;
  ms: number;
}

export interface WhisperStatus {
  ready: boolean;
  binaryPath?: string;
  modelPath?: string;
  message: string;
}

export interface WhisperConfig {
  binaryPath?: string;
  modelPath?: string;
  userDataDir: string;
  resourcesDir?: string;
  /** Spoken language (the app language by default). The default models are multilingual. */
  language?: Language;
}

const MODEL_URLS = {
  tiny: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin",
  base: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
} as const;

export type WhisperModelPreset = keyof typeof MODEL_URLS;

function isExecutable(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.F_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

export function findWhisperBinary(config: Pick<WhisperConfig, "binaryPath" | "resourcesDir">): string | undefined {
  const isWin = process.platform === "win32";
  const exe = isWin ? ".exe" : "";
  const candidates: string[] = [];

  if (config.binaryPath?.trim()) candidates.push(config.binaryPath.trim());
  if (config.resourcesDir) {
    candidates.push(path.join(config.resourcesDir, "whisper", `whisper-cli${exe}`));
    candidates.push(path.join(config.resourcesDir, "whisper", `whisper${exe}`));
  }
  if (!isWin) {
    candidates.push("/opt/homebrew/bin/whisper-cli", "/usr/local/bin/whisper-cli", "/opt/homebrew/bin/whisper-cpp");
  }

  for (const candidate of candidates) {
    if (isExecutable(candidate)) return candidate;
  }

  const pathDirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const names = [`whisper-cli${exe}`, `whisper-cpp${exe}`];
  for (const dir of pathDirs) {
    for (const name of names) {
      const full = path.join(dir, name);
      if (isExecutable(full)) return full;
    }
  }
  return undefined;
}

export function findWhisperModel(config: Pick<WhisperConfig, "modelPath" | "userDataDir" | "resourcesDir">): string | undefined {
  if (config.modelPath?.trim() && isExecutable(config.modelPath.trim())) {
    return config.modelPath.trim();
  }
  const searchDirs = [
    path.join(config.userDataDir, "models"),
    ...(config.resourcesDir ? [path.join(config.resourcesDir, "whisper")] : []),
  ];
  const preferredOrder = ["ggml-base-q5_1.bin", "ggml-base.bin", "ggml-tiny-q5_1.bin", "ggml-tiny.bin", "ggml-small.bin"];
  for (const dir of searchDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of preferredOrder) {
      const full = path.join(dir, name);
      if (isExecutable(full)) return full;
    }
    try {
      const anyBin = fs.readdirSync(dir).find((f) => f.endsWith(".bin") && !f.endsWith(".tmp"));
      if (anyBin) return path.join(dir, anyBin);
    } catch {
      // Ignore
    }
  }
  return undefined;
}

export function getWhisperStatus(config: WhisperConfig): WhisperStatus {
  const binaryPath = findWhisperBinary(config);
  const modelPath = findWhisperModel(config);
  if (binaryPath && modelPath) {
    return { ready: true, binaryPath, modelPath, message: t("Local Whisper ready (100% offline).") };
  }
  if (!binaryPath && !modelPath) {
    return {
      ready: false,
      message: t("Local Whisper not set up: install whisper-cpp (brew install whisper-cpp), then download a model."),
    };
  }
  if (!binaryPath) {
    return {
      ready: false,
      modelPath,
      message: t("Model found, but the whisper-cli binary is missing (install whisper-cpp or set its path)."),
    };
  }
  return {
    ready: false,
    binaryPath,
    message: t("whisper-cli found. Download a speech model (tiny, ~75 MB) to enable local dictation."),
  };
}

/** Cleans up raw whisper.cpp text output (timestamps, silence markers). */
export function cleanWhisperOutput(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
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

  const tmpFile = path.join(os.tmpdir(), `coach-voice-${randomUUID()}.wav`);
  try {
    await fsp.writeFile(tmpFile, wav);
    const { stdout } = await execFileAsync(
      status.binaryPath,
      ["-m", status.modelPath, "-l", config.language ?? getLanguage(), "-nt", "-np", "-f", tmpFile],
      { timeout: 10_000, windowsHide: true, maxBuffer: 512 * 1024 },
    );
    const text = cleanWhisperOutput(stdout);
    if (!text) return { ok: false, error: t("No speech detected."), ms: Date.now() - started };
    return { ok: true, text, ms: Date.now() - started };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { ok: false, error: t("Whisper failed: {message}", { message }), ms: Date.now() - started };
  } finally {
    await fsp.rm(tmpFile, { force: true }).catch(() => undefined);
  }
}

/** Downloads an official GGML model into userData/models, atomically. */
export async function downloadWhisperModel(
  userDataDir: string,
  preset: WhisperModelPreset = "tiny",
  onProgress?: (percent: number) => void,
): Promise<{ ok: boolean; modelPath?: string; error?: string }> {
  const url = MODEL_URLS[preset];
  const modelsDir = path.join(userDataDir, "models");
  const target = path.join(modelsDir, `ggml-${preset}.bin`);
  const tmp = `${target}.${randomUUID()}.tmp`;

  try {
    await fsp.mkdir(modelsDir, { recursive: true });
    const res = await fetch(url, { redirect: "follow" });
    if (!res.ok || !res.body) return { ok: false, error: t("Download refused ({status}).", { status: res.status }) };

    const total = Number(res.headers.get("content-length") ?? 0);
    let received = 0;
    const file = fs.createWriteStream(tmp);

    const reader = res.body.getReader();
    try {
      while (true) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        file.write(chunk);
        received += chunk.byteLength;
        if (total > 0 && onProgress) {
          onProgress(Math.min(99, Math.round((received / total) * 100)));
        }
      }
    } finally {
      reader.releaseLock();
    }
    await new Promise<void>((resolve, reject) => {
      file.end(() => resolve());
      file.on("error", reject);
    });

    await fsp.rename(tmp, target);
    onProgress?.(100);
    return { ok: true, modelPath: target };
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => undefined);
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
