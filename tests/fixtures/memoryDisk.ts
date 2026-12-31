import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";

type Call = (...args: unknown[]) => unknown;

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

/** The calls about two paths. Every other one takes its path first, or none at all. */
const TWO_PATHS = /^(rename|copyFile|cp|link|symlink)(Sync)?$/;
/** The calls of fs.promises that give an iterator at once, not a promise. */
const ITERATORS = new Set(["watch", "glob"]);

/** The full path in an argument, in any of the forms fs takes; undefined for anything else (a descriptor, for example). */
function pathIn(arg: unknown, from = ""): string | undefined {
  if (typeof arg === "string") return path.resolve(from, arg);
  if (arg instanceof Uint8Array) return path.resolve(from, Buffer.from(arg).toString());
  if (arg instanceof URL && arg.protocol === "file:") return fileURLToPath(arg);
  return undefined;
}

/**
 * What is under one folder, kept in memory: a simulated hour then costs no real wait for the disk, whose speed depends
 * on the computer (flushes, antivirus). Only what the app next to a simulated Zwift asks of the disk is there; any other
 * folder stays on the real one. A call not covered here fails when it is about the folder: the real disk knows nothing of
 * the files kept in memory, and a test could pass for the wrong reason.
 */
export class MemoryDisk {
  private readonly files = new Map<string, Content>();
  private readonly folders: Set<string>;
  private readonly opened = new Map<number, Content>();
  private readonly root: string;
  /** Below zero, where the real disk has no open file. */
  private lastFd = -1000;

  constructor(root: string) {
    this.root = path.resolve(root);
    this.folders = new Set([this.root]);
  }

  private holds(file: string | undefined): boolean {
    return file !== undefined && (file === this.root || file.startsWith(this.root + path.sep));
  }

  /**
   * Answers every call about the folder, until the mocks are restored. fs and fs.promises are two objects whose functions
   * do not go through each other: both are watched.
   */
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
    // Thrown at once by the calls with a callback too: an error given to a callback is easily taken for a missing file,
    // and the callback of fs.exists takes no error at all.
    this.watch(fs, calls, (error) => {
      throw error;
    });
    this.watch(fs.promises, this.promises, (error, name) => {
      if (ITERATORS.has(name)) throw error;
      return Promise.reject(error);
    });
  }

  /**
   * Spies on all the functions of `api`, listed from Node itself so that none is forgotten. Its classes are left alone:
   * its streams open their file with fs.open, which is watched.
   */
  private watch(api: object, inMemory: Record<string, Call>, refuse: (error: Error, name: string) => unknown): void {
    const disk = api as Record<string, Call>;
    for (const name of Object.keys(disk).filter((key) => /^[a-z]/.test(key) && typeof disk[key] === "function")) {
      const original = disk[name] as Call;
      const answer = (real: Call, known?: Call): Call => (...args) => {
        if (!this.concerns(name, args)) return real(...args);
        const paths = args.slice(0, TWO_PATHS.test(name) ? 2 : 1).map((arg) => pathIn(arg));
        // Moving a file from one disk to the other is not covered either.
        if (!known || paths.some((file) => file !== undefined && !this.holds(file))) return refuse(new Error(`Not in this disk: ${name}`), name);
        return known(...args.map((arg, i) => paths[i] ?? arg));
      };
      const spy = vi.spyOn(disk, name).mockImplementation(answer(original.bind(api), inMemory[name]));
      // The functions Node hangs on its own: fs.realpath.native, and the one util.promisify takes for fs.exists.
      for (const key of Reflect.ownKeys(original)) {
        const variant: unknown = key === "prototype" ? undefined : Reflect.get(original, key);
        if (typeof variant === "function") Object.defineProperty(spy, key, { value: answer(variant.bind(api) as Call), configurable: true });
      }
    }
  }

  /** Whether a call is about the folder, or about a file opened here. */
  private concerns(name: string, args: unknown[]): boolean {
    const [target, second] = args;
    if (typeof target === "number") return this.opened.has(target);
    if (name.startsWith("glob")) {
      const cwd = pathIn((second as { cwd?: unknown } | undefined)?.cwd);
      return this.holds(cwd) || [target].flat().some((pattern) => this.holds(pathIn(pattern, cwd)));
    }
    return this.holds(pathIn(target)) || (TWO_PATHS.test(name) && this.holds(pathIn(second)));
  }

  /** The calls of fs.promises about the folder. */
  private readonly promises = {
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
  } as unknown as Record<string, Call>;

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
