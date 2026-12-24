import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { vi } from "vitest";
import { isRaceInProgress, pendingRace, RaceInProgressStore, resumeRace } from "../../app/main/raceInProgress";
import { watchZwift } from "../../app/main/zwift";
import { RaceEngine, type RaceSource } from "../../app/renderer/src/race/engine";
import { connect, disconnect } from "../../app/renderer/src/race/liveSensors";
import type { SensorEvents } from "../../app/renderer/src/ble/sensors";
import type { CourseMessage, GameProgressMessage, PendingRace, RaceInProgress } from "../../app/shared/api";
import { LiveZwift } from "./liveZwift";

export const MODEL = { cp: 250, wPrime: 20_000 };
const WEIGHT_KG = 72;

/** The sensors' callbacks, captured by the mock of ble/sensors in the test file. */
export const sensorLinks: Partial<Record<"power" | "hr", SensorEvents>> = {};

interface WatchedFile {
  file: string;
  intervalS: number;
  seenMs: number;
  listener: (now: fs.Stats, before: fs.Stats) => void;
}

/**
 * Borduro next to a simulated Zwift, on a clock moved second by second.
 *
 * Everything between the game's files and the race window is the app's own code: the file and log watchers, the Zwift
 * adapter, the course service, the race engine and the race saved on disk. Only the edges are replaced: the clock, the
 * operating system's file notifications (fired here, at the pace the app asks for), the Bluetooth link and Electron's
 * messages between the two halves of the app.
 */
export class LiveRace {
  readonly dir = fs.mkdtempSync(path.join(os.tmpdir(), "borduro-live-"));
  readonly zwift = new LiveZwift(this.dir, (file) => this.written(file));
  engine: RaceEngine | undefined;
  /** What the app last knew, as the main process keeps it for the race window. */
  course: CourseMessage | undefined;
  private game: GameProgressMessage | undefined;
  private readonly files = new Set<WatchedFile>();
  private readonly folders = new Set<{ dir: string; listener: (event: string, name: string) => void }>();
  private gameListeners = new Set<(m: GameProgressMessage) => void>();
  private courseListeners = new Set<(c: CourseMessage | undefined) => void>();
  private stopApp: (() => void) | undefined;
  private store: RaceInProgressStore | undefined;
  private elapsedS = 0;
  /** File operations under way: the simulated second only ends once they are done. */
  private pendingIo = 0;

  constructor(startMs: number) {
    vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    vi.setSystemTime(startMs);
    this.trackIo();
    vi.spyOn(fs, "watchFile").mockImplementation(((file: string, options: { interval: number }, listener: WatchedFile["listener"]) => {
      this.files.add({ file, intervalS: options.interval / 1000, seenMs: this.mtimeMs(file), listener });
    }) as unknown as typeof fs.watchFile);
    vi.spyOn(fs, "unwatchFile").mockImplementation(((file: string, listener: WatchedFile["listener"]) => {
      for (const w of this.files) if (w.file === file && w.listener === listener) this.files.delete(w);
    }) as unknown as typeof fs.unwatchFile);
    vi.spyOn(fs, "watch").mockImplementation(((dir: string, listener: (event: string, name: string) => void) => {
      const entry = { dir, listener };
      this.folders.add(entry);
      return { on: () => undefined, close: () => this.folders.delete(entry) };
    }) as unknown as typeof fs.watch);
    vi.stubGlobal("window", { addEventListener: () => undefined, coach: this.bridge() });
  }

  get nowMs(): number {
    return Date.now();
  }

  /** Borduro is launched. */
  async launch(): Promise<void> {
    this.store = new RaceInProgressStore(path.join(this.dir, "userData", "race-in-progress.json"));
    this.game = undefined;
    this.course = undefined;
    this.stopApp = watchZwift(
      this.zwift.activitiesDir,
      {
        onProgress: (m) => {
          this.game = m;
          this.gameListeners.forEach((cb) => cb(structuredClone(m)));
        },
        onRoute: () => undefined,
        onNewRide: () => undefined,
        onCourse: (c) => {
          this.course = c;
          this.courseListeners.forEach((cb) => cb(structuredClone(c)));
        },
      },
      { courseIndexFile: path.join(this.dir, "userData", "course-index.json"), weightKg: () => WEIGHT_KG },
    );
    await this.settle();
  }

  /** Borduro disappears (crash, kill): nothing is closed properly, only the last save on disk remains. */
  async kill(): Promise<void> {
    await this.settle();
    this.engine?.stop();
    this.engine = undefined;
    this.stopApp?.();
    this.stopApp = undefined;
    this.gameListeners.clear();
    this.courseListeners.clear();
    disconnect("power");
    disconnect("hr");
    await this.settle();
  }

  async connectSensors(): Promise<void> {
    await connect("power");
    await connect("hr");
  }

  start(raceDistanceM: number, source: RaceSource = { kind: "sensors" }): RaceEngine {
    this.engine = new RaceEngine(MODEL, raceDistanceM, source, () => undefined, undefined, WEIGHT_KG, undefined, "race", true);
    this.engine.start();
    return this.engine;
  }

  pending(): Promise<PendingRace | undefined> {
    return pendingRace({ store: this.store as RaceInProgressStore, journalDir: this.journalDir, activitiesDir: this.zwift.activitiesDir, nowMs: this.nowMs });
  }

  get journalDir(): string {
    return path.join(this.dir, "userData", "courses");
  }

  saved(): Promise<RaceInProgress | undefined> {
    return (this.store as RaceInProgressStore).read();
  }

  async resume(): Promise<RaceEngine> {
    const message = await resumeRace(this.store as RaceInProgressStore, this.zwift.activitiesDir);
    if (!message) throw new Error("No race in progress");
    const { resume } = message.state;
    const source: RaceSource = { kind: "sensors", ...(resume.source.kind === "sensors" && resume.source.fromRideStart && { fromRideStart: true }) };
    this.engine = new RaceEngine(resume.model, resume.raceDistanceM, source, () => undefined, undefined, WEIGHT_KG, undefined, resume.mode, true, message);
    this.engine.start();
    await this.settle();
    return this.engine;
  }

  /** Lets `seconds` go by without riding. */
  async wait(seconds: number): Promise<void> {
    for (let i = 0; i < seconds; i++) await this.second();
  }

  /**
   * Rides until `until` says stop, checking the app each second once its files are read. The power also reaches the
   * app through the sensors, when they are connected.
   */
  async ride(until: () => boolean, each: () => void = () => undefined, power: (t: number) => number = () => 230): Promise<void> {
    for (let i = 0; i < 4 * 3600; i++) {
      const watts = power(i);
      this.zwift.ride(this.nowMs, watts, 10 + 0.8 * Math.sin(i / 25));
      sensorLinks.power?.onValue("power", watts);
      sensorLinks.hr?.onValue("hr", 150);
      await this.second();
      each();
      if (until()) return;
    }
    throw new Error("The ride never reached its end");
  }

  close(): void {
    this.engine?.stop();
    this.stopApp?.();
    disconnect("power");
    disconnect("hr");
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    fs.rmSync(this.dir, { recursive: true, force: true });
  }

  private async second(): Promise<void> {
    this.elapsedS += 1;
    vi.advanceTimersByTime(1000);
    for (const w of [...this.files]) {
      if (this.elapsedS % w.intervalS !== 0) continue;
      const mtimeMs = this.mtimeMs(w.file);
      if (mtimeMs === w.seenMs) continue;
      w.seenMs = mtimeMs;
      const stat = fs.statSync(w.file);
      w.listener(stat, stat);
    }
    await this.settle();
  }

  private mtimeMs = (file: string) => fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;

  private written(file: string): void {
    for (const f of [...this.folders]) if (f.dir === path.dirname(file)) f.listener("change", path.basename(file));
  }

  /** Waits for the reads and writes under way, and for what they set off. */
  private async settle(): Promise<void> {
    for (let quiet = 0; quiet < 3; ) {
      await new Promise((resolve) => setImmediate(resolve));
      quiet = this.pendingIo === 0 ? quiet + 1 : 0;
    }
  }

  private trackIo(): void {
    const io = fs.promises as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    for (const name of ["readFile", "readdir", "stat", "open", "rename", "rm", "mkdir", "writeFile"]) {
      const real = (io[name] as (...args: unknown[]) => Promise<unknown>).bind(fs.promises);
      vi.spyOn(io, name).mockImplementation(async (...args) => {
        this.pendingIo += 1;
        try {
          const result = await real(...args);
          return name === "open" ? this.trackHandle(result as fs.promises.FileHandle) : result;
        } finally {
          this.pendingIo -= 1;
        }
      });
    }
  }

  /** Writing, flushing and closing an open file count too: on a slow disk they outlast the opening by far. */
  private trackHandle(handle: fs.promises.FileHandle): fs.promises.FileHandle {
    const io = handle as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    for (const name of ["read", "stat", "readFile", "writeFile", "sync", "close"]) {
      const real = (io[name] as (...args: unknown[]) => Promise<unknown>).bind(handle);
      io[name] = async (...args) => {
        this.pendingIo += 1;
        try {
          return await real(...args);
        } finally {
          this.pendingIo -= 1;
        }
      };
    }
    return handle;
  }

  /** What the preload script offers the race window. */
  private bridge() {
    const on = <T>(listeners: Set<T>) => (cb: T) => (listeners.add(cb), () => listeners.delete(cb));
    return {
      expectBle: () => undefined,
      logSensorEvent: () => undefined,
      onCoachDelta: () => () => undefined,
      onRivals: () => () => undefined,
      onGameProgress: on(this.gameListeners),
      onScreenReading: () => () => undefined,
      onScreenStatus: () => () => undefined,
      screenStatus: async () => ({ state: "idle" }),
      onCourse: on(this.courseListeners),
      getLiveGame: async () => ({ ...(this.game && { game: structuredClone(this.game) }), ...(this.course && { course: structuredClone(this.course) }) }),
      phrase: async () => ({ error: "No model in this test" }),
      autosaveRace: async (state: unknown) => {
        const copy = structuredClone(state);
        if (!isRaceInProgress(copy)) throw new Error("Invalid race in progress");
        await this.store?.write(copy);
      },
    };
  }
}
