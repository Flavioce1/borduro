import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryDisk } from "./fixtures/memoryDisk";

type Calls = Record<string, (...args: unknown[]) => unknown>;

let parent: string;
let root: string;
let inside: string;
let outside: string;

beforeEach(() => {
  parent = fs.mkdtempSync(path.join(os.tmpdir(), "borduro-memory-disk-"));
  root = path.join(parent, "root");
  inside = path.join(root, "ride.txt");
  // Its name starts like the folder's, but it is next to it, not inside.
  outside = path.join(parent, "root-notes.txt");
  fs.mkdirSync(root);
  fs.writeFileSync(outside, "real");
  new MemoryDisk(root).install();
  fs.writeFileSync(inside, "memory");
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(parent, { recursive: true, force: true });
});

const refused = (name: string) => new Error(`Not in this disk: ${name}`);

describe("a call the disk in memory does not cover", () => {
  it.each(["existsSync", "readFileSync", "readdirSync", "appendFileSync", "unlinkSync", "rmSync", "lstatSync", "createReadStream", "createWriteStream"])(
    "fails for fs.%s",
    (name) => {
      expect(() => (fs as unknown as Calls)[name]?.(inside, "utf8")).toThrow(refused(name));
    },
  );

  it.each(["stat", "readFile", "unlink", "exists", "readdir"])("fails at once for fs.%s, without its callback", (name) => {
    const callback = vi.fn();
    expect(() => (fs as unknown as Calls)[name]?.(inside, callback)).toThrow(refused(name));
    expect(callback).not.toHaveBeenCalled();
  });

  it.each(["appendFile", "unlink", "lstat", "realpath", "truncate"])("rejects for fs.promises.%s", async (name) => {
    await expect((fsp as unknown as Calls)[name]?.(inside)).rejects.toThrow(refused(name));
  });

  it("fails for the iterators of fs.promises", () => {
    expect(() => fsp.watch(root)).toThrow(refused("watch"));
    expect(() => fsp.glob("*.txt", { cwd: root })).toThrow(refused("glob"));
  });

  it("fails when either of two paths is in the folder", async () => {
    const other = path.join(root, "copy.txt");
    const pairs: [string, string][] = [[inside, outside], [outside, other], [inside, other]];
    for (const [from, to] of pairs) {
      expect(() => fs.copyFileSync(from, to)).toThrow(refused("copyFileSync"));
      expect(() => fs.linkSync(from, to)).toThrow(refused("linkSync"));
      await expect(fsp.copyFile(from, to)).rejects.toThrow(refused("copyFile"));
    }
    expect(() => fs.renameSync(outside, other)).toThrow(refused("renameSync"));
    await expect(fsp.rename(inside, outside)).rejects.toThrow(refused("rename"));
  });

  it("fails whatever the form of the path", () => {
    for (const file of [pathToFileURL(inside), Buffer.from(inside), `${parent}/other/../root/ride.txt`]) {
      expect(() => fs.existsSync(file)).toThrow(refused("existsSync"));
    }
  });

  it("fails for the variants Node hangs on its functions", () => {
    expect(() => fs.realpathSync.native(inside)).toThrow(refused("realpathSync"));
    expect(() => promisify(fs.exists)(inside)).toThrow(refused("exists"));
  });

  it("fails for a stream made without fs.createReadStream", async () => {
    const error = await new Promise((resolve) => new fs.ReadStream(inside as never).on("error", resolve));
    expect(error).toEqual(refused("open"));
  });

  it("fails for a file opened in memory", () => {
    const fd = fs.openSync(inside, "r");
    expect(() => fs.fstatSync(fd)).toThrow(refused("fstatSync"));
    fs.closeSync(fd);
  });
});

it("still answers the calls it covers, without the real disk", async () => {
  await expect(fsp.readFile(inside, "utf8")).resolves.toBe("memory");
  const fd = fs.openSync(inside, "r");
  const buffer = Buffer.alloc(6);
  expect(fs.readSync(fd, buffer, 0, 6, 0)).toBe(6);
  expect(buffer.toString()).toBe("memory");
  fs.closeSync(fd);
  fs.renameSync(inside, path.join(root, "moved.txt"));
  await expect(fsp.readdir(root)).resolves.toEqual(["moved.txt"]);
  vi.restoreAllMocks();
  expect(fs.readdirSync(root)).toEqual([]);
});

it("leaves the paths out of the folder to the real disk", async () => {
  const copy = path.join(parent, "copy.txt");
  expect(fs.existsSync(outside)).toBe(true);
  expect(fs.readFileSync(outside, "utf8")).toBe("real");
  await fsp.copyFile(outside, copy);
  await expect(promisify(fs.readFile)(copy, "utf8")).resolves.toBe("real");
  await expect(promisify(fs.exists)(copy)).resolves.toBe(true);
  expect(path.basename(fs.realpathSync.native(copy))).toBe("copy.txt");
  const fd = fs.openSync(copy, "r+");
  fs.writeSync(fd, "REAL");
  expect(fs.fstatSync(fd).size).toBe(4);
  expect((await promisify(fs.read)(fd, Buffer.alloc(4), 0, 4, 0)).bytesRead).toBe(4);
  fs.closeSync(fd);
  vi.restoreAllMocks();
  expect(fs.readdirSync(parent).sort()).toEqual(["copy.txt", "root", "root-notes.txt"]);
  expect(fs.readFileSync(copy, "utf8")).toBe("REAL");
});
