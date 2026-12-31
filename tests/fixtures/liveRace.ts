import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, vi } from "vitest";
import { isRaceInProgress, pendingRace, RaceInProgressStore, resumeRace } from "../../app/main/raceInProgress";
import { saveRace } from "../../app/main/raceJournal";
import { watchZwift } from "../../app/main/zwift";
import { RaceEngine, type RaceSource } from "../../app/renderer/src/race/engine";
import { connect, disconnect } from "../../app/renderer/src/race/liveSensors";
import type { CourseMessage, GameProgressMessage, GameStatus, PendingRace, RaceInProgress, RaceJournal, RideMode } from "../../app/shared/api";
import type { RiderFacts } from "../../src/coach/rider";
import type { GameApp } from "../../src/game/running";
import type { RivalsSnapshot } from "../../src/rivals/types";
import { LiveZwift, type SimRoute } from "./liveZwift";
import { MemoryDisk } from "./memoryDisk";
import { sensorLinks } from "./sensorLinks";

export const MODEL = { cp: 250, wPrime: 20_000 };
const WEIGHT_KG = 72;
/** A made-up rider of that profile, for the rules that need best efforts and heart rates. */
export const RIDER: RiderFacts = {
  cpW: 250, wPrimeKJ: 20, weightKg: WEIGHT_KG, best5sW: 900, best1minW: 480, best5minW: 315, best20minW: 266,
  profileRides: 24, newestRideDays: 2, weekRides: 3, weekHours: 4, weekKm: 120, monthHours: 16, monthKm: 480, hrAtCp: 168, maxHrSeen: 188,
};

/** Agreement with the game's display asked for by the field test. */
export const HUD_TOLERANCE_M = 50;
/** One second of riding (11 m) and the fastest correction of the finish (25 m). */
export const MAX_STEP_M = 40;

export interface Followed {
  maxStepM: number;
  crossedMs: number | undefined;
  finishedMs: number | undefined;
}

export function expectFinishAtTheLine(seen: Followed): void {
  expect(seen.crossedMs).toBeDefined();
  expect(seen.finishedMs).toBeDefined();
  const delayS = ((seen.finishedMs as number) - (seen.crossedMs as number)) / 1000;
  expect(delayS).toBeGreaterThanOrEqual(0);
  expect(delayS).toBeLessThanOrEqual(3);
}

type AsyncCall = (...args: unknown[]) => Promise<unknown>;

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
  readonly zwift: LiveZwift;
  engine: RaceEngine | undefined;
  /** What the list of programs tells of Zwift, undefined as long as it could not be read. */
  zwiftRuns: boolean | undefined;
  /** What the app last knew, as the main process keeps it for the race window. */
  course: CourseMessage | undefined;
  /** The speed follows the power and the road, by the game's physics; else about 36 km/h, whatever the power. */
  physics = false;
  /** Heart rate (bpm) on the strap and in the game's file, each second. */
  heart: (power: number) => number = () => 150;
  private game: GameProgressMessage | undefined;
  private rivals: RivalsSnapshot | undefined;
  private readonly files = new Set<WatchedFile>();
  private readonly folders = new Set<{ dir: string; listener: (event: string, name: string) => void }>();
  private gameListeners = new Set<(m: GameProgressMessage) => void>();
  private courseListeners = new Set<(c: CourseMessage | undefined) => void>();
  private rivalsListeners = new Set<(r: RivalsSnapshot) => void>();
  private statusListeners = new Set<(s: GameStatus) => void>();
  private status: GameStatus = {};
  private stopApp: (() => void) | undefined;
  private store: RaceInProgressStore | undefined;
  private elapsedS = 0;
  /** File operations under way: the simulated second only ends once they are done. */
  private pendingIo = 0;

  /**
   * With `disk: "memory"`, the files of the game and of the app never reach the real disk: for long simulated times,
   * whose thousands of writes would each wait for it.
   */
  constructor(startMs: number, options: { disk?: "real" | "memory" } = {}) {
    vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    vi.setSystemTime(startMs);
    if (options.disk === "memory") new MemoryDisk(this.dir).install();
    this.trackIo();
    this.zwift = new LiveZwift(this.dir, (file) => this.written(file));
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
    this.rivals = undefined;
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
      { courseIndexFile: path.join(this.dir, "userData", "course-index.json"), weightKg: () => WEIGHT_KG, running: () => this.zwiftRuns },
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
    this.rivalsListeners.clear();
    this.statusListeners.clear();
    disconnect("power");
    disconnect("hr");
    await this.settle();
  }

  async connectSensors(): Promise<void> {
    await connect("power");
    await connect("hr");
  }

  /** Start, or "Join" with `fromRideStart`. In a ride there is no finish line, and the distance is 0. */
  start(raceDistanceM: number, source: RaceSource = { kind: "sensors" }, options: { mode?: RideMode; rider?: RiderFacts } = {}): RaceEngine {
    this.engine = new RaceEngine(MODEL, raceDistanceM, source, () => undefined, undefined, WEIGHT_KG, options.rider, options.mode ?? "race", true);
    this.engine.start();
    return this.engine;
  }

  /** The rider presses Finish: the race stops and goes to the journal, as in App.tsx. Returns what was saved. */
  async finish(): Promise<RaceJournal> {
    const engine = this.engine as RaceEngine;
    engine.stop();
    const journal = structuredClone(engine.journal());
    await saveRace(this.journalDir, journal);
    await (this.store as RaceInProgressStore).clear(journal.date);
    await this.settle();
    this.engine = undefined;
    return journal;
  }

  /** Sauce for Zwift sends the riders around, and what it knows of the rider. It does so about once a second. */
  sauce(snapshot: Omit<RivalsSnapshot, "updatedAtMs" | "source">): void {
    this.rivals = { ...snapshot, updatedAtMs: this.nowMs, source: "sauce" };
    this.rivalsListeners.forEach((cb) => cb(structuredClone(this.rivals as RivalsSnapshot)));
  }

  /** The game Borduro sees among the programs of the computer: undefined once it was closed or has crashed. */
  running(game: GameApp | undefined): void {
    this.status = game ? { game } : {};
    this.statusListeners.forEach((cb) => cb(structuredClone(this.status)));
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
      const hr = Math.round(this.heart(watts));
      const cadence = watts > 0 ? 90 : 0;
      this.zwift.ride(this.nowMs, watts, this.physics ? undefined : 10 + 0.8 * Math.sin(i / 25), hr, cadence);
      sensorLinks.power?.onValue("power", watts);
      sensorLinks.power?.onValue("cadence", cadence);
      sensorLinks.hr?.onValue("hr", hr);
      await this.second();
      each();
      if (until()) return;
    }
    throw new Error("The ride never reached its end");
  }

  /** The sensors go on sending for `seconds` while the game writes nothing: closed, crashed, or back in its menu. */
  async pedal(seconds: number, power: number, each: () => void = () => undefined): Promise<void> {
    for (let i = 0; i < seconds; i++) {
      sensorLinks.power?.onValue("power", power);
      sensorLinks.power?.onValue("cadence", power > 0 ? 90 : 0);
      sensorLinks.hr?.onValue("hr", Math.round(this.heart(power)));
      await this.second();
      each();
    }
  }

  /** The game is open, a route chosen, and Borduro launched with its sensors. */
  async ready(route: SimRoute): Promise<void> {
    this.zwift.open(this.nowMs);
    await this.launch();
    await this.connectSensors();
    this.zwift.chooseRoute(route, this.nowMs);
    await this.wait(10);
  }

  /** A whole ride on the route, up to 300 m past its finish, then saved in the game. */
  async rideOnce(route: SimRoute): Promise<void> {
    this.zwift.startRide(this.nowMs);
    await this.ride(() => this.zwift.distanceM > route.firstFinishM + 300);
    this.zwift.saveRide(this.nowMs);
    await this.wait(10);
  }

  /** The distance to go Borduro shows. */
  get remainingM(): number {
    return this.engine?.progress()?.remainingM ?? Number.NaN;
  }

  /** How far that is from the game's own display. */
  errorM(laps = 1): number {
    return Math.abs(this.remainingM - this.zwift.toGoM(laps));
  }

  untilToGo = (m: number, laps = 1) => () => this.zwift.toGoM(laps) <= m;

  /** Watches the distance to go each second: the largest jump, and when the game and the app put the finish. */
  follow(laps = 1): { seen: Followed; each: () => void } {
    const seen: Followed = { maxStepM: 0, crossedMs: undefined, finishedMs: undefined };
    let previousM: number | undefined;
    const each = () => {
      const p = this.engine?.progress();
      if (this.zwift.toGoM(laps) === 0) seen.crossedMs ??= this.nowMs;
      if (p?.finished) seen.finishedMs ??= this.nowMs;
      // At the finish line, the distance drops to zero on purpose.
      if (p && !p.finished && previousM !== undefined) seen.maxStepM = Math.max(seen.maxStepM, Math.abs(p.remainingM - previousM));
      previousM = p?.remainingM;
    };
    return { seen, each };
  }

  close(): void {
    this.engine?.stop();
    this.stopApp?.();
    disconnect("power");
    disconnect("hr");
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    // On Windows, a file just written may still be held for a moment by another program (an antivirus, for example).
    fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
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
    const io = fs.promises as unknown as Record<string, AsyncCall>;
    for (const name of ["readFile", "readdir", "stat", "access", "open", "rename", "rm", "mkdir", "writeFile"]) {
      const current = io[name] as AsyncCall;
      // Spying twice gives the same spy: the answers of the disk in memory have to be taken out of it first.
      const inMemory = vi.isMockFunction(current) ? (current.getMockImplementation() as AsyncCall | undefined) : undefined;
      const answer = (inMemory ?? (current as AsyncCall)).bind(fs.promises);
      vi.spyOn(io, name).mockImplementation(async (...args) => {
        this.pendingIo += 1;
        try {
          const result = await answer(...args);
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
      onBleDevices: () => () => undefined,
      logSensorEvent: () => undefined,
      onCoachDelta: () => () => undefined,
      onRivals: on(this.rivalsListeners),
      onGameProgress: on(this.gameListeners),
      onGameStatus: on(this.statusListeners),
      gameStatus: async () => structuredClone(this.status),
      onCourse: on(this.courseListeners),
      getLiveGame: async () => structuredClone({
        ...(this.game && { game: this.game }), ...(this.course && { course: this.course }), ...(this.rivals && { rivals: this.rivals }),
      }),
      phrase: async () => ({ error: "No model in this test" }),
      autosaveRace: async (state: unknown) => {
        const copy = structuredClone(state);
        if (!isRaceInProgress(copy)) throw new Error("Invalid race in progress");
        await this.store?.write(copy);
      },
    };
  }
}
