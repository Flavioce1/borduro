import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { NeuralModelSpec } from "../shared/neuralVoice";
import { t } from "../shared/i18n";
import { MODEL_RENAME_WAITS_MS, renameWithRetry } from "./raceJournal";

/**
 * Downloads the neural voice model into the user's data folder: file by file, resumed where a previous attempt
 * stopped, retried on network errors, and checked against the SHA-256 pinned in the catalog. A file only takes
 * its final name once its checksum matches, and the model only counts as installed once every file is there.
 */

export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;

export interface DownloadOptions {
  fetch?: FetchLike;
  /** Whole-model progress, 0 to 100. */
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
  /** Attempts per file before giving up (network error, server error or checksum mismatch). */
  attempts?: number;
  /** Delay before the second attempt; doubled for each further one. */
  retryDelayMs?: number;
  /** Abort an attempt when no response or body chunk arrives within this time. */
  stallTimeoutMs?: number;
}

export type DownloadResult = { ok: true } | { ok: false; error: string };

/** Written last: its presence means every file was downloaded and checked. */
const MARKER = "installed.json";

/** Abort an attempt when neither the response nor the next body chunk arrives in time. */
const STALL_TIMEOUT_MS = 30_000;

export const modelDir = (root: string, spec: NeuralModelSpec) => path.join(root, spec.id);

/** True when every file of the model is in place (the checksums were verified when they were downloaded). */
export async function isModelInstalled(dir: string, spec: NeuralModelSpec): Promise<boolean> {
  try {
    const marker = JSON.parse(await fsp.readFile(path.join(dir, MARKER), "utf8")) as { id?: string; files?: Record<string, string> };
    if (marker.id !== spec.id) return false;
    for (const file of spec.files) {
      if (marker.files?.[file.name] !== file.sha256) return false;
      const stat = await fsp.stat(path.join(dir, file.name));
      if (stat.size !== file.size) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

const sizeOf = async (file: string) => (await fsp.stat(file).catch(() => undefined))?.size ?? 0;

class RetryableError extends Error {}

/** The rider reads why a download failed: the program's own words ("fetch failed", "terminated") would not help them. */
const cutOff = (e: unknown) => (e instanceof RetryableError ? e : new RetryableError(t("Check your Internet connection.")));

/** Why a download failed, for the rider: what the system says of its files ("EACCES: permission denied") goes to the console. */
export function downloadProblem(e: unknown, bytes: number): string {
  const { code, message } = e as NodeJS.ErrnoException;
  if (code === "ENOSPC") return t("There is not enough space on the disk: the model takes {mb} MB.", { mb: Math.round(bytes / 1e6) });
  // Only the system gives a code: what the download itself finds wrong is already in plain words.
  if (!code) return message;
  console.error("Model not written:", e);
  return t("Borduro cannot write in its data folder.");
}

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new Error("Aborted"));
    }, { once: true });
  });

/** Races an attempt step against a per-step no-data timer, aborting `controller` if it stalls. */
function withStallTimeout<T>(promise: Promise<T>, ms: number, controller: AbortController, fileName: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      controller.signal.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = () =>
      finish(() => reject(controller.signal.reason instanceof Error ? controller.signal.reason : new Error("Aborted")));
    const timer = setTimeout(() => {
      const error = new RetryableError(t("{file} stalled.", { file: fileName }));
      finish(() => reject(error));
      controller.abort(error);
    }, ms);
    if (controller.signal.aborted) {
      onAbort();
      return;
    }
    controller.signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error)),
    );
  });
}

/** Downloads one file to `<name>.part`, resuming a partial one, then checks it and gives it its final name. */
async function fetchFile(
  dir: string,
  baseUrl: string,
  file: NeuralModelSpec["files"][number],
  fetchImpl: FetchLike,
  onBytes: (bytes: number) => void,
  stallTimeoutMs: number,
  signal?: AbortSignal,
): Promise<void> {
  const target = path.join(dir, file.name);
  const part = `${target}.part`;
  let have = await sizeOf(part);
  if (have > file.size) {
    await fsp.rm(part, { force: true });
    have = 0;
  }
  if (have < file.size) {
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error("Aborted");
    const controller = new AbortController();
    const onAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      let res: Response;
      try {
        res = await withStallTimeout(
          fetchImpl(file.url ?? baseUrl + file.name, { headers: have > 0 ? { Range: `bytes=${have}-` } : {}, signal: controller.signal }),
          stallTimeoutMs,
          controller,
          file.name,
        );
      } catch (e) {
        if (signal?.aborted) throw e;
        throw cutOff(e);
      }
      if (res.status >= 500 || res.status === 429) throw new RetryableError(t("Download refused ({status}).", { status: res.status }));
      if (!res.ok || !res.body) throw new Error(t("Download refused ({status}).", { status: res.status }));
      // A server that ignores the range sends the whole file again: start over.
      if (have > 0 && res.status !== 206) {
        onBytes(-have);
        have = 0;
      }
      const out = fs.createWriteStream(part, { flags: have > 0 ? "a" : "w" });
      let writeError: Error | undefined;
      out.on("error", (error) => {
        writeError ??= error;
      });
      // Closed after the last write, or after destroy(): the file is never left open behind an error.
      const closed = new Promise<void>((resolve) => out.once("close", () => resolve()));
      let received = have;
      const reader = res.body.getReader();
      try {
        while (true) {
          const { done, value } = await withStallTimeout(reader.read(), stallTimeoutMs, controller, file.name);
          if (done) break;
          received += value.byteLength;
          if (received > file.size) throw new Error(t("{file} is larger than expected.", { file: file.name }));
          if (writeError) throw writeError;
          if (!out.write(value)) await Promise.race([new Promise<void>((resolve) => out.once("drain", () => resolve())), closed]);
          onBytes(value.byteLength);
        }
      } catch (e) {
        const retryable = !signal?.aborted && !writeError && (e instanceof RetryableError || e instanceof TypeError);
        if (retryable) out.end();
        else out.destroy();
        await closed;
        if (writeError) throw writeError;
        if (!retryable) throw e;
        // A connection cut or stalled mid-file keeps what arrived: the next attempt resumes from there.
        throw cutOff(e);
      } finally {
        void reader.cancel().catch(() => undefined);
      }
      out.end();
      await closed;
      if (writeError) throw writeError;
      if (received < file.size) throw new RetryableError(t("{file} was cut short.", { file: file.name }));
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  }
  if ((await sha256File(part)) !== file.sha256) {
    await fsp.rm(part, { force: true });
    onBytes(-file.size);
    throw new RetryableError(t("{file} is damaged (checksum mismatch).", { file: file.name }));
  }
  await renameWithRetry(part, target, MODEL_RENAME_WAITS_MS);
}

/** Downloads every missing file of the model into `dir`, then writes the installed marker. */
export async function downloadModel(dir: string, spec: NeuralModelSpec, options: DownloadOptions = {}): Promise<DownloadResult> {
  const fetchImpl = options.fetch ?? ((url, init) => fetch(url, { ...init, redirect: "follow" }));
  const attempts = options.attempts ?? 4;
  const retryDelayMs = options.retryDelayMs ?? 1500;
  const stallTimeoutMs = options.stallTimeoutMs ?? STALL_TIMEOUT_MS;
  const total = spec.files.reduce((sum, file) => sum + file.size, 0);
  let done = 0;
  let lastPercent = -1;
  const report = (bytes: number) => {
    done = Math.max(0, done + bytes);
    const percent = Math.min(99, Math.floor((done / total) * 100));
    if (percent !== lastPercent) {
      lastPercent = percent;
      options.onProgress?.(percent);
    }
  };

  try {
    await fsp.mkdir(dir, { recursive: true });
    await fsp.rm(path.join(dir, MARKER), { force: true });
    for (const file of spec.files) {
      const target = path.join(dir, file.name);
      await fsp.mkdir(path.dirname(target), { recursive: true });
      // A file kept from an earlier download is reused only if it still matches.
      if ((await sizeOf(target)) === file.size && (await sha256File(target)) === file.sha256) {
        report(file.size);
        continue;
      }
      await fsp.rm(target, { force: true });
      report(await sizeOf(`${target}.part`));
      for (let attempt = 1; ; attempt++) {
        try {
          await fetchFile(dir, spec.baseUrl, file, fetchImpl, report, stallTimeoutMs, options.signal);
          break;
        } catch (e) {
          if (!(e instanceof RetryableError) || attempt >= attempts || options.signal?.aborted) throw e;
          await wait(retryDelayMs * 2 ** (attempt - 1), options.signal);
        }
      }
    }
    const marker = { id: spec.id, files: Object.fromEntries(spec.files.map((file) => [file.name, file.sha256])) };
    await fsp.writeFile(path.join(dir, MARKER), JSON.stringify(marker, null, 2));
    options.onProgress?.(100);
    return { ok: true };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOSPC") {
      // Left full, the disk could not save the settings nor the race in progress either.
      await Promise.all(spec.files.map((file) => fsp.rm(path.join(dir, `${file.name}.part`), { force: true }).catch(() => undefined)));
    }
    return { ok: false, error: downloadProblem(e, total) };
  }
}
