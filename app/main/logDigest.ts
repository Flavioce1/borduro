import fs from "node:fs";

/** What Borduro reads in the log: the date, the rider's position, the route and the state of the game. */
const KEPT = ["FPS ", "[Route]", "[GameState]", "Log Time:"];
const TIME = /^\[(\d{1,2}):(\d{2}):(\d{2})\]/;
/** Last bytes read, checked again before reading further: a log started again does not hold them at the same place. */
const CHECK_BYTES = 256;
const NEWLINE = 0x0a;

/**
 * Zwift's log, read as the game writes it. The log grows for as long as the game is open and changes every few
 * seconds during a ride: only its new lines are read each time, and only those that matter are kept, in their order.
 *
 * Reading the kept lines gives the same result as reading the whole log. Lines carry the time of day only, so the
 * first and last dated lines are kept too, and both sides of any step back in time (midnight).
 */
export class LogDigest {
  private offset = 0;
  private check: Buffer = Buffer.alloc(0);
  private kept = "";
  /** Lines to keep from the text being read. */
  private added: string[] = [];
  private lastDated: { line: string; seconds: number; kept: boolean } | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {}

  /** Reads what was added since the last call. Gives the kept lines, from the start of the log. */
  read(): Promise<string> {
    const next = this.queue.then(() => this.readNew());
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async readNew(): Promise<string> {
    const handle = await fs.promises.open(this.file, "r");
    try {
      const { size } = await handle.stat();
      let from = this.offset - this.check.length;
      let bytes = await readBytes(handle, from, size);
      if (!bytes.subarray(0, this.check.length).equals(this.check)) {
        this.restart();
        from = 0;
        bytes = await readBytes(handle, 0, size);
      }
      // The game may be in the middle of a line: half a position or half a name is not one. It is read next time.
      const end = bytes.lastIndexOf(NEWLINE) + 1;
      const start = this.check.length;
      if (end > start) {
        for (const line of bytes.toString("utf8", start, end - 1).split("\n")) this.add(line);
        this.release();
        this.offset = from + end;
        this.check = Buffer.from(bytes.subarray(Math.max(0, end - CHECK_BYTES), end));
      }
    } finally {
      await handle.close();
    }
    const last = this.lastDated;
    return last && !last.kept ? `${this.kept}${last.line}\n` : this.kept;
  }

  /** Copies the kept lines out of the text just read: a piece of a long string keeps all of it in memory. */
  private release(): void {
    this.kept += copy(this.added.map((line) => `${line}\n`).join(""));
    this.added = [];
    if (this.lastDated) this.lastDated.line = copy(this.lastDated.line);
  }

  private restart(): void {
    this.offset = 0;
    this.check = Buffer.alloc(0);
    this.kept = "";
    this.lastDated = undefined;
  }

  private add(line: string): void {
    const time = TIME.exec(line);
    let keep = KEPT.some((words) => line.includes(words));
    if (time) {
      const seconds = (Number(time[1]) * 60 + Number(time[2])) * 60 + Number(time[3]);
      const before = this.lastDated;
      if (!before) keep = true;
      else if (seconds < before.seconds) {
        if (!before.kept) this.added.push(before.line);
        keep = true;
      }
      this.lastDated = { line, seconds, kept: keep };
    }
    if (keep) this.added.push(line);
  }
}

const copy = (text: string): string => Buffer.from(text).toString();

/** The bytes of an open file between two places, or fewer when it is cut short meanwhile. */
async function readBytes(handle: fs.promises.FileHandle, from: number, to: number): Promise<Buffer> {
  const bytes = Buffer.alloc(Math.max(0, to - from));
  let length = 0;
  while (length < bytes.length) {
    const { bytesRead } = await handle.read(bytes, length, bytes.length - length, from + length);
    if (bytesRead === 0) break;
    length += bytesRead;
  }
  return bytes.subarray(0, length);
}
