import fs from "node:fs/promises";
import path from "node:path";
import { sanitizeEvent, type SensorLogEvent } from "../../src/sensors/sensorLog";

/**
 * Writes the sensor event log (src/sensors/sensorLog.ts) as JSON Lines, one file per local day:
 * `<dir>/sensors-YYYY-MM-DD.jsonl`. Appends, so a restart continues the day's file; each session starts with a
 * `session-start` line. Writes are buffered and asynchronous: the renderer only sends a message and never waits.
 *
 * Size limits: a file stops at `maxFileBytes` (a `capped` line says so) and files older than `keepDays` are deleted.
 * A normal ride writes a few kilobytes per hour, so the cap only matters if something loops.
 */

export const LOG_FILE = /^sensors-(\d{4}-\d{2}-\d{2})\.jsonl$/;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const KEEP_DAYS = 30;
const FLUSH_DELAY_MS = 2000;
const FLUSH_BYTES = 64 * 1024;
/** A renderer time further than this from the main clock is replaced by the main clock. */
const MAX_CLOCK_SKEW_MS = 10 * 60_000;

const pad = (n: number) => String(n).padStart(2, "0");

/** Local date of a time, as written in the file name. */
export function logDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const logFileName = (ms: number): string => `sensors-${logDate(ms)}.jsonl`;

/**
 * One line of the file: ISO time `t`, milliseconds since the app started `ms`, then the event's own fields
 * (a minute's start becomes an ISO `start`).
 */
export function formatLine(event: SensorLogEvent, appStartMs: number): string {
  const { atMs, ...fields } = event;
  const head = { t: new Date(atMs).toISOString(), ms: Math.round(atMs - appStartMs) };
  if (fields.type === "minute") {
    const { type, startMs, ...rest } = fields;
    return JSON.stringify({ ...head, type, start: new Date(startMs).toISOString(), ...rest });
  }
  return JSON.stringify({ ...head, ...fields });
}

/** Whether the file's last line is the `capped` marker (a later session must not add to it). */
async function endsCapped(file: string, size: number): Promise<boolean> {
  if (size === 0) return false;
  const handle = await fs.open(file, "r");
  try {
    const length = Math.min(size, 512);
    const { buffer } = await handle.read(Buffer.alloc(length), 0, length, size - length);
    const last = buffer.toString("utf8").trimEnd().split("\n").pop() ?? "";
    return last.includes('"type":"capped"');
  } finally {
    await handle.close();
  }
}

export interface SensorLogOptions {
  dir: string;
  /** Wall-clock time the app started: `ms` in each line counts from it. */
  appStartMs: number;
  /** Extra fields of the session-start line (app version, platform). Nothing personal. */
  session?: Record<string, string | number>;
  maxFileBytes?: number;
  keepDays?: number;
  flushDelayMs?: number;
  now?: () => number;
}

interface Pending {
  file: string;
  atMs: number;
  line: string;
}

export class SensorLogWriter {
  private buffer: Pending[] = [];
  private bufferBytes = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private chain: Promise<void> = Promise.resolve();
  private writing = 0;
  /** Size of each file written this session (read from disk the first time). */
  private readonly sizes = new Map<string, number>();
  /** Files that already have this session's start line. */
  private readonly started = new Set<string>();
  private readonly capped = new Set<string>();
  private prunedDate: string | undefined;
  private lastFile: string | undefined;
  private warned = false;
  private readonly now: () => number;
  private readonly maxFileBytes: number;
  private readonly keepDays: number;
  private readonly flushDelayMs: number;

  constructor(private readonly options: SensorLogOptions) {
    this.now = options.now ?? Date.now;
    this.maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
    this.keepDays = options.keepDays ?? KEEP_DAYS;
    this.flushDelayMs = options.flushDelayMs ?? FLUSH_DELAY_MS;
  }

  /** True while lines wait to be written (the app waits for them before quitting). */
  get pending(): boolean {
    return this.buffer.length > 0 || this.writing > 0;
  }

  /** Queues an event sent by the renderer; anything malformed is dropped. Returns whether it was kept. */
  write(input: unknown): boolean {
    const event = sanitizeEvent(input);
    if (!event) return false;
    const now = this.now();
    const atMs = Math.abs(event.atMs - now) <= MAX_CLOCK_SKEW_MS ? event.atMs : now;
    const line = formatLine({ ...event, atMs }, this.options.appStartMs);
    this.buffer.push({ file: path.join(this.options.dir, logFileName(atMs)), atMs, line });
    this.bufferBytes += line.length + 1;
    if (this.bufferBytes >= FLUSH_BYTES) void this.flush();
    else this.timer ??= setTimeout(() => void this.flush(), this.flushDelayMs);
    return true;
  }

  /** Writes everything queued so far. Never rejects: a log that cannot be written must not disturb the ride. */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    const batch = this.buffer;
    this.buffer = [];
    this.bufferBytes = 0;
    if (batch.length === 0) return this.chain;
    this.writing++;
    this.chain = this.chain
      .then(() => this.writeBatch(batch))
      .catch((error: unknown) => {
        if (!this.warned) console.warn("Sensor log not written:", error);
        this.warned = true;
      })
      .finally(() => {
        this.writing--;
      });
    return this.chain;
  }

  /** What "Show log file" reveals: the newest log file, or the folder when there is none yet. */
  async revealPath(): Promise<string> {
    await this.flush();
    const { dir } = this.options;
    await fs.mkdir(dir, { recursive: true });
    if (this.lastFile) return this.lastFile;
    const files = (await fs.readdir(dir)).filter((name) => LOG_FILE.test(name)).sort();
    const newest = files[files.length - 1];
    return newest ? path.join(dir, newest) : dir;
  }

  private async writeBatch(batch: Pending[]): Promise<void> {
    await fs.mkdir(this.options.dir, { recursive: true });
    const byFile = new Map<string, Pending[]>();
    for (const item of batch) byFile.set(item.file, [...(byFile.get(item.file) ?? []), item]);
    for (const [file, items] of byFile) {
      const first = items[0] as Pending;
      await this.pruneOnce(first.atMs);
      if (this.capped.has(file)) continue;
      let size = this.sizes.get(file);
      if (size === undefined) {
        size = await fs.stat(file).then((s) => s.size, () => 0);
        if (size >= this.maxFileBytes || (await endsCapped(file, size))) {
          // Already full from an earlier session, which said so.
          this.capped.add(file);
          continue;
        }
      }
      const lines: string[] = [];
      if (!this.started.has(file)) {
        lines.push(this.sessionLine(first.atMs, this.started.size > 0));
        this.started.add(file);
      }
      lines.push(...items.map((item) => item.line));
      let chunk = "";
      for (const line of lines) {
        const bytes = Buffer.byteLength(line) + 1;
        if (size + bytes > this.maxFileBytes) {
          const atMs = items[items.length - 1]?.atMs ?? first.atMs;
          chunk += `${JSON.stringify({ t: new Date(atMs).toISOString(), ms: Math.round(atMs - this.options.appStartMs), type: "capped", maxBytes: this.maxFileBytes })}\n`;
          this.capped.add(file);
          break;
        }
        chunk += `${line}\n`;
        size += bytes;
      }
      await fs.appendFile(file, chunk, "utf8");
      this.sizes.set(file, size);
      this.lastFile = file;
    }
  }

  private sessionLine(atMs: number, continued: boolean): string {
    return JSON.stringify({
      t: new Date(atMs).toISOString(),
      ms: Math.round(atMs - this.options.appStartMs),
      type: "session-start",
      // The session went on past midnight: same session, new file.
      ...(continued && { continued: true }),
      appStart: new Date(this.options.appStartMs).toISOString(),
      ...this.options.session,
    });
  }

  /** Deletes the files older than `keepDays`, once a day. */
  private async pruneOnce(atMs: number): Promise<void> {
    const today = logDate(atMs);
    if (this.prunedDate === today) return;
    this.prunedDate = today;
    const cutoff = logDate(atMs - this.keepDays * 24 * 3600_000);
    const names = await fs.readdir(this.options.dir).catch(() => [] as string[]);
    await Promise.all(
      names.map((name) => {
        const date = LOG_FILE.exec(name)?.[1];
        return date !== undefined && date < cutoff ? fs.rm(path.join(this.options.dir, name), { force: true }) : undefined;
      }),
    );
  }
}
