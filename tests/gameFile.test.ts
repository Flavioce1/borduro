import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import FitParser from "fit-file-parser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { watchActivitiesDir, watchGameFile } from "../app/main/gameFile";
import type { GameProgressMessage } from "../app/shared/api";
import { parseFitDetailed } from "../src/history/fit";
import { fitFile } from "./fixtures/fitFile";

interface FakeWatcher {
  on: (event: string, cb: (err: Error) => void) => FakeWatcher;
  emitChange: (event: string, filename: string | null) => void;
  emitError: (err: Error) => void;
  close: ReturnType<typeof vi.fn<() => void>>;
}

function createFakeTimers() {
  let nextId = 1;
  const scheduled: { id: number; ms: number; fn: () => void; cleared: boolean }[] = [];
  const fakeSetTimeout = (fn: () => void, ms: number) => {
    const id = nextId++;
    scheduled.push({ id, ms, fn, cleared: false });
    return id as unknown as ReturnType<typeof setTimeout>;
  };
  const fakeClearTimeout = (timer: ReturnType<typeof setTimeout>) => {
    const id = timer as unknown as number;
    const entry = scheduled.find((t) => t.id === id);
    if (entry) entry.cleared = true;
  };
  const runNext = () => {
    const entry = scheduled.find((t) => !t.cleared);
    if (!entry) return false;
    entry.cleared = true;
    entry.fn();
    return true;
  };
  const pending = () => scheduled.filter((t) => !t.cleared);
  return { scheduled, setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout, runNext, pending };
}

function createFakeWatch(impl: (attempt: number, listener: (event: string, filename: string | Buffer | null) => void) => FakeWatcher | "throw") {
  let attempts = 0;
  const watchers: FakeWatcher[] = [];
  const watch = vi.fn((_dir: string, listener: (event: string, filename: string | Buffer | null) => void) => {
    attempts++;
    const result = impl(attempts, listener);
    if (result === "throw") {
      throw Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" });
    }
    watchers.push(result);
    return result;
  });
  return { watch, watchers, getAttempts: () => attempts };
}

function makeFakeWatcher(listener: (event: string, filename: string | Buffer | null) => void): FakeWatcher {
  const errorListeners: ((err: Error) => void)[] = [];
  const close = vi.fn<() => void>();
  const watcher = {
    on(event: string, cb: (err: Error) => void) {
      if (event === "error") errorListeners.push(cb);
      return watcher;
    },
    close,
    emitChange(event: string, filename: string | null) {
      listener(event, filename);
    },
    emitError(err: Error) {
      for (const cb of [...errorListeners]) cb(err);
    },
  };
  return watcher;
}

const tempDirs: string[] = [];
function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "borduro-gamefile-"));
  tempDirs.push(dir);
  return dir;
}

const start = Date.UTC(2026, 11, 21, 9, 0, 0) / 1000;
const points = [0, 1, 2].map((i) => ({ atS: start + i, distanceM: 500 + 10 * i, power: 210 + i }));

afterEach(() => {
  vi.useRealTimers();
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("watchActivitiesDir", () => {
  it("retries when the folder is missing at startup and detects saved rides once it appears", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const dir = makeTempDir();
    const activitiesDir = path.join(dir, "Activities");
    const timers = createFakeTimers();
    const fake = createFakeWatch((attempt, listener) => {
      if (attempt < 3) return "throw";
      return makeFakeWatcher(listener);
    });
    const onNewRide = vi.fn();

    const stop = watchActivitiesDir(activitiesDir, onNewRide, {
      watch: fake.watch,
      setTimeout: timers.setTimeout,
      clearTimeout: timers.clearTimeout,
    });

    try {
      expect(fake.getAttempts()).toBe(1);
      expect(timers.pending()).toHaveLength(1);
      expect(timers.pending()[0]?.ms).toBe(5000);

      // Still missing on second attempt: schedules another retry.
      expect(timers.runNext()).toBe(true);
      expect(fake.getAttempts()).toBe(2);
      expect(timers.pending()).toHaveLength(1);

      // Folder is created and a finished ride is written before the third attempt.
      fs.mkdirSync(activitiesDir, { recursive: true });
      fs.writeFileSync(path.join(activitiesDir, "2026-12-21-09-00-00.fit"), fitFile(points, false));

      expect(timers.runNext()).toBe(true);
      expect(fake.getAttempts()).toBe(3);
      expect(timers.pending()).toHaveLength(0);

      fake.watchers[0]!.emitChange("rename", "2026-12-21-09-00-00.fit");
      vi.advanceTimersByTime(1500);
      expect(onNewRide).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  it("closes a broken watcher and retries after an error event", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const activitiesDir = makeTempDir();
    fs.writeFileSync(path.join(activitiesDir, "2026-12-21-09-00-00.fit"), fitFile(points, false));
    const timers = createFakeTimers();
    const fake = createFakeWatch((_attempt, listener) => makeFakeWatcher(listener));
    const onNewRide = vi.fn();

    const stop = watchActivitiesDir(activitiesDir, onNewRide, {
      watch: fake.watch,
      setTimeout: timers.setTimeout,
      clearTimeout: timers.clearTimeout,
    });

    try {
      expect(fake.watchers).toHaveLength(1);
      const first = fake.watchers[0]!;

      // Repeated errors on the same watcher only close it once and schedule one retry.
      first.emitError(new Error("EPERM: folder removed"));
      first.emitError(new Error("EPERM: folder removed again"));

      expect(first.close).toHaveBeenCalledTimes(1);
      expect(timers.pending()).toHaveLength(1);
      expect(timers.pending()[0]?.ms).toBe(5000);

      expect(timers.runNext()).toBe(true);
      expect(fake.watchers).toHaveLength(2);
      expect(timers.pending()).toHaveLength(0);

      fake.watchers[1]!.emitChange("rename", "2026-12-21-09-00-00.fit");
      vi.advanceTimersByTime(1500);
      expect(onNewRide).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  it("cancels pending retry timers and stops retrying when stopped", () => {
    const timers = createFakeTimers();
    const fake = createFakeWatch(() => "throw");
    const stop = watchActivitiesDir("/does/not/exist", () => undefined, {
      watch: fake.watch,
      setTimeout: timers.setTimeout,
      clearTimeout: timers.clearTimeout,
    });

    expect(fake.getAttempts()).toBe(1);
    expect(timers.pending()).toHaveLength(1);

    stop();
    expect(timers.pending()).toHaveLength(0);
    // Even if a previously queued callback runs after stop, it does not re-watch.
    timers.scheduled[0]?.fn();
    expect(fake.getAttempts()).toBe(1);
  });

  it("does not retry when an active watcher emits error after stop", () => {
    const timers = createFakeTimers();
    const fake = createFakeWatch((_attempt, listener) => makeFakeWatcher(listener));
    const stop = watchActivitiesDir("/some/dir", () => undefined, {
      watch: fake.watch,
      setTimeout: timers.setTimeout,
      clearTimeout: timers.clearTimeout,
    });

    const watcher = fake.watchers[0]!;
    stop();
    expect(watcher.close).toHaveBeenCalledTimes(1);

    watcher.emitError(new Error("closing"));
    expect(timers.pending()).toHaveLength(0);
    expect(fake.getAttempts()).toBe(1);
  });
});

describe("watchGameFile", () => {
  it("retries when the folder is missing or the watcher errors, and picks up a recording ride", async () => {
    const dir = makeTempDir();
    const activitiesDir = path.join(dir, "Activities");
    const timers = createFakeTimers();
    const fake = createFakeWatch((attempt, listener) => {
      if (attempt === 1) return "throw";
      return makeFakeWatcher(listener);
    });
    const messages: GameProgressMessage[] = [];

    const stop = watchGameFile(activitiesDir, (m) => messages.push(m), undefined, {
      watch: fake.watch,
      setTimeout: timers.setTimeout,
      clearTimeout: timers.clearTimeout,
    });

    try {
      expect(fake.getAttempts()).toBe(1);
      expect(timers.pending()).toHaveLength(1);

      // Simulate folder disappearing again via watcher error after first recovery.
      expect(timers.runNext()).toBe(true);
      expect(fake.watchers).toHaveLength(1);
      const first = fake.watchers[0]!;
      first.emitError(new Error("drive disconnected"));
      expect(first.close).toHaveBeenCalledTimes(1);
      expect(timers.pending()).toHaveLength(1);

      // Create folder and recording FIT file before the next retry attaches.
      fs.mkdirSync(activitiesDir, { recursive: true });
      fs.writeFileSync(path.join(activitiesDir, "2026-12-21-09-00-00.fit"), fitFile(points, true));

      expect(timers.runNext()).toBe(true);
      expect(fake.watchers).toHaveLength(2);
      expect(timers.pending()).toHaveLength(0);

      // Wait briefly for the async scan + parse of the recording file.
      await vi.waitFor(() => {
        expect(messages.some((m) => m.progress !== undefined)).toBe(true);
      });
    } finally {
      stop();
    }
  });

  it("reads the ride again when Windows refuses it for a moment", async () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, "2026-12-21-09-00-00.fit"), fitFile(points, true));
    const held = Object.assign(new Error("held by the game"), { code: "EBUSY" });
    const read = vi.spyOn(fs.promises, "readFile").mockRejectedValueOnce(held).mockRejectedValueOnce(held);
    const messages: GameProgressMessage[] = [];
    const stop = watchGameFile(dir, (m) => messages.push(m));
    try {
      await vi.waitFor(() => expect(messages).toHaveLength(1), 3000);
      expect(messages[0]?.error).toBeUndefined();
      expect(messages[0]?.progress?.distanceM).toBe(520);
      expect(read).toHaveBeenCalledTimes(3);
    } finally {
      stop();
      read.mockRestore();
    }
  });

  it("decodes what the game added to the ride, not the whole ride at each write", async () => {
    const file = path.join(makeTempDir(), "2026-12-21-09-00-00.fit");
    const ride = fitFile(Array.from({ length: 3600 }, (_, i) => ({ atS: start + i, distanceM: 10 * i, power: 200 + (i % 60) })), true);
    const whole = await parseFitDetailed(ride);
    const changed = new Map<unknown, (now: fs.Stats) => void>();
    const watchFile = vi.spyOn(fs, "watchFile").mockImplementation(((name: string, _options: unknown, listener: (now: fs.Stats) => void) => changed.set(name, listener)) as never);
    const decode = vi.spyOn(FitParser.prototype, "parse");
    const onRide = vi.fn();
    const write = (from: number, to: number) => {
      fs.appendFileSync(file, ride.subarray(from, to));
      const now = Date.now() / 1000;
      fs.utimesSync(file, now, now - 60 + to / 4096);
    };
    // The game writes blocks of 4 KB, which end in the middle of a record.
    write(0, 4096);
    const stop = watchGameFile(path.dirname(file), () => undefined, onRide);
    try {
      for (let writes = 1; ; writes++) {
        await vi.waitFor(() => expect(onRide).toHaveBeenCalledTimes(writes), { interval: 1 });
        const bytes = decode.mock.calls.reduce((n, [content]) => n + content.byteLength, 0);
        expect(bytes).toBeLessThan(4096 + 100);
        decode.mockClear();
        if (writes * 4096 >= ride.length) break;
        write(writes * 4096, (writes + 1) * 4096);
        changed.get(file)?.(fs.statSync(file));
      }
      expect(onRide).toHaveBeenCalledTimes(10);
      expect(onRide).toHaveBeenLastCalledWith(file, whole.startMs, whole.samples, true);
    } finally {
      stop();
      watchFile.mockRestore();
      decode.mockRestore();
    }
  });

  it("cancels pending retry timers when stopped", () => {
    const timers = createFakeTimers();
    const fake = createFakeWatch(() => "throw");
    const stop = watchGameFile("/does/not/exist", () => undefined, undefined, {
      watch: fake.watch,
      setTimeout: timers.setTimeout,
      clearTimeout: timers.clearTimeout,
    });

    expect(fake.getAttempts()).toBe(1);
    expect(timers.pending()).toHaveLength(1);

    stop();
    expect(timers.pending()).toHaveLength(0);
    timers.scheduled[0]?.fn();
    expect(fake.getAttempts()).toBe(1);
  });
});
