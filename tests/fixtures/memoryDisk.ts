import fs from "node:fs";
import path from "node:path";
import { vi } from "vitest";

type Call = (...args: unknown[]) => unknown;
export type AsyncCall = (...args: unknown[]) => Promise<unknown>;

/** The content of a file. An open file keeps its own after a rename, as on a real disk. */
interface Content {
  bytes: Buffer;
  mtimeMs: number;
}

const failure = (code: string, call: string, file: string) => Object.assign(new Error(`${code}: ${call} '${file}'`), { code });
const bytesOf = (content: string | Uint8Array) => (typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content));
const statOf = ({ bytes, mtimeMs }: Content) => ({ size: bytes.length, mtimeMs, isFile: () => true, isDirectory: () => false });

function readAt({ bytes }: Content, buffer: Uint8Array, offset: number, length: number, position: number): number {
  const part = bytes.subarray(position, position + length);
  buffer.set(part, offset);
  return part.length;
}

/**
 * What is under one folder, kept in memory: a simulated hour then costs no real wait for the disk, whose speed depends
 * on the computer (flushes, antivirus). Only what the app next to a simulated Zwift asks of the disk is there; any other
 * folder stays on the real one.
 */
export class MemoryDisk {
  private readonly files = new Map<string, Content>();
  private readonly folders: Set<string>;
  private readonly opened = new Map<number, Content>();
  /** Below zero, where the real disk has no open file. */
  private lastFd = -1000;

  constructor(private readonly root: string) {
    this.folders = new Set([root]);
  }

  holds(file: unknown): boolean {
    return typeof file === "string" && (file === this.root || file.startsWith(this.root + path.sep));
  }

  /** Answers the synchronous calls about the folder, until the mocks are restored. */
  install(): void {
    const calls = {
      statSync: (file: string, options?: { throwIfNoEntry?: boolean }) => {
        if (options?.throwIfNoEntry === false && !this.files.has(file)) return undefined;
        return statOf(this.content(file, "stat"));
      },
      mkdirSync: (dir: string) => this.mkdir(dir),
      writeFileSync: (file: string, content: string | Uint8Array) => this.write(file, content),
      utimesSync: (file: string, _atimeS: number, mtimeS: number) => {
        this.content(file, "utime").mtimeMs = Math.round(mtimeS * 1000);
      },
      renameSync: (from: string, to: string) => this.rename(from, to),
      openSync: (file: string) => {
        const content = this.content(file, "open");
        this.opened.set(--this.lastFd, content);
        return this.lastFd;
      },
      readSync: (fd: number, buffer: Uint8Array, offset: number, length: number, position: number) =>
        readAt(this.opened.get(fd) as Content, buffer, offset, length, position),
      closeSync: (fd: number) => {
        this.opened.delete(fd);
      },
    } as unknown as Record<string, Call>;
    const disk = fs as unknown as Record<string, Call>;
    for (const [name, inMemory] of Object.entries(calls)) {
      const real = (disk[name] as Call).bind(fs);
      vi.spyOn(disk, name).mockImplementation((...args) => {
        const [target] = args;
        return this.holds(target) || (typeof target === "number" && this.opened.has(target)) ? inMemory(...args) : real(...args);
      });
    }
  }

  /** The calls of fs.promises about the folder. */
  readonly promises = {
    readFile: async (file: string, encoding?: BufferEncoding) => {
      const { bytes } = this.content(file, "open");
      return encoding ? bytes.toString(encoding) : Buffer.from(bytes);
    },
    writeFile: async (file: string, content: string | Uint8Array) => this.write(file, content),
    readdir: async (dir: string, options?: { withFileTypes?: boolean }) => {
      if (!this.folders.has(dir)) throw failure("ENOENT", "scandir", dir);
      const inside = (all: Iterable<string>) => [...all].filter((entry) => entry !== dir && path.dirname(entry) === dir);
      const entries = [...inside(this.files.keys()), ...inside(this.folders)].sort();
      return entries.map((entry) => {
        const name = path.basename(entry);
        return options?.withFileTypes ? { name, isFile: () => this.files.has(entry), isDirectory: () => this.folders.has(entry) } : name;
      });
    },
    stat: async (file: string) => statOf(this.content(file, "stat")),
    access: async (file: string) => {
      if (!this.folders.has(file)) this.content(file, "access");
    },
    mkdir: async (dir: string) => this.mkdir(dir),
    rename: async (from: string, to: string) => this.rename(from, to),
    rm: async (file: string, options?: { force?: boolean }) => {
      if (!this.files.delete(file) && !options?.force) throw failure("ENOENT", "rm", file);
    },
    open: async (file: string, flags = "r") => {
      if (flags === "wx") {
        if (this.files.has(file)) throw failure("EEXIST", "open", file);
        this.write(file, "");
      } else if (flags !== "r") throw new Error(`Not in this disk: open with "${flags}"`);
      return this.handle(this.content(file, "open"));
    },
  } as unknown as Record<string, AsyncCall>;

  private handle(content: Content) {
    return {
      read: async (buffer: Uint8Array, offset: number, length: number, position: number) => ({
        bytesRead: readAt(content, buffer, offset, length, position),
        buffer,
      }),
      stat: async () => statOf(content),
      readFile: async () => Buffer.from(content.bytes),
      writeFile: async (added: string | Uint8Array) => {
        content.bytes = Buffer.concat([content.bytes, bytesOf(added)]);
        content.mtimeMs = Date.now();
      },
      sync: async () => undefined,
      close: async () => undefined,
    };
  }

  private content(file: string, call: string): Content {
    const content = this.files.get(file);
    if (!content) throw failure("ENOENT", call, file);
    return content;
  }

  private mkdir(dir: string): void {
    for (let d = dir; this.holds(d); d = path.dirname(d)) this.folders.add(d);
  }

  private write(file: string, content: string | Uint8Array): void {
    if (!this.folders.has(path.dirname(file))) throw failure("ENOENT", "open", file);
    const known = this.files.get(file);
    const written = { bytes: bytesOf(content), mtimeMs: Date.now() };
    if (known) Object.assign(known, written);
    else this.files.set(file, written);
  }

  private rename(from: string, to: string): void {
    const content = this.content(from, "rename");
    if (!this.folders.has(path.dirname(to))) throw failure("ENOENT", "rename", to);
    this.files.delete(from);
    this.files.set(to, content);
  }
}
