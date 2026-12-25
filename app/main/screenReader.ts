import { chooseGame, gameWindows, runningGames, type GameApp } from "../../src/game/running";
import { HUD_REGION, readDisplay, type DisplayValues, type ScreenGame } from "../../src/screen/display";
import type { Token } from "../../src/screen/ocr";
import { ScreenTracker, type ScreenReading } from "../../src/screen/tracker";
import { SCREEN_MODEL, type ScreenCaptureRequest, type ScreenFrame, type ScreenState, type ScreenStatus } from "../shared/screen";
import { downloadModel, isModelInstalled, type DownloadResult } from "./voiceModel";

/**
 * Detects the running game (Zwift, Rouvy or MyWhoosh) and, when the rider turned it on, reads the numbers Rouvy and
 * MyWhoosh show: the interface captures one part of the game's window, a worker process reads it, and the values
 * confirmed over time go back to the interface. Pictures stay in memory and never leave the computer.
 */

export type ScreenWorkerRequest =
  | { type: "init"; addonPath: string; modelDir: string }
  | { type: "read"; game: ScreenGame; width: number; height: number; data: Uint8Array };
export type ScreenWorkerReply = { type: "ready" } | { type: "tokens"; tokens: Token[] } | { type: "error"; message: string };

export interface ScreenWorkerHandle {
  postMessage(message: ScreenWorkerRequest): void;
  onMessage(callback: (message: ScreenWorkerReply) => void): void;
  onExit(callback: () => void): void;
  kill(): void;
}

export interface ScreenReaderDeps {
  /** Folder of the downloaded model. */
  modelDir: string;
  /** The ONNX Runtime package, undefined when this system has none. */
  addonPath: string | undefined;
  enabled: () => boolean;
  /** Test recording asked for. */
  pictures: () => boolean;
  /** Undefined when the system could not say what runs. */
  programs: () => Promise<string[] | undefined>;
  /** What Zwift's own files say: its rider moves, a ride is open in it. */
  zwift?: () => { moving: boolean; open: boolean };
  windows: () => Promise<{ id: string; name: string }[]>;
  /** macOS: whether Borduro may see other windows. */
  permitted: () => boolean;
  fork: () => ScreenWorkerHandle;
  onStatus: (status: ScreenStatus) => void;
  /** A window to capture, or undefined to stop. */
  onCapture: (request: ScreenCaptureRequest | undefined) => void;
  onReading: (reading: ScreenReading) => void;
  /** Every picture read, with what was read in it and what was kept (test recording). */
  onRead?: (frame: ScreenFrame, read: DisplayValues, kept: ScreenReading | undefined) => void;
  download?: (dir: string, onProgress: (percent: number) => void) => Promise<DownloadResult>;
  installed?: (dir: string) => Promise<boolean>;
}

/** How often the running game is looked for. */
const TICK_MS = 4000;
/** Without any value for this long, the status says the numbers are not found. */
const LOST_MS = 6000;
/** A worker that fails this many times in a row is not started again. */
const MAX_FAILURES = 3;
/** A worker that takes longer than this to start, or to read one picture, is stuck. */
const START_LIMIT_MS = 60_000;
const READ_LIMIT_MS = 20_000;
/**
 * The very same picture for this long while the game shows a speed: its window is no longer drawn (hidden, minimized,
 * crashed), and its numbers are not those of now. In a ride, the clock and the road never stop changing.
 */
const FROZEN_MS = 5000;
/**
 * Without the numbers for this long in one window, the next one is tried, or this one captured again: long enough for a
 * slow computer to read it, and for the rider to close a menu.
 */
const TRY_MS = 20_000;
/** A ride this short is at its start, where nobody moves yet. */
const AT_START_M = 500;

/** What is missing to read a window. */
const MISSING: readonly ScreenState[] = ["needs-permission", "no-window", "searching"];

const readOnScreen = (game: GameApp | undefined): game is ScreenGame => game === "rouvy" || game === "mywhoosh";

interface GameWindow {
  id: string;
  game: ScreenGame;
}

export class ScreenReader {
  private game: GameApp | undefined;
  private state: ScreenState = "idle";
  private percent: number | undefined;
  private downloadError: string | undefined;
  private modelReady = false;
  /** Its window may be that of another game open, looked at while the one followed shows no number. */
  private capture: ScreenCaptureRequest | undefined;
  /** One per game: each keeps what was confirmed of its ride while another one is looked at. */
  private trackers: Partial<Record<ScreenGame, ScreenTracker>> = {};
  private worker: { handle: ScreenWorkerHandle; ready: boolean; startedMs: number } | undefined;
  /** The picture being read: one at a time, those that come meanwhile are dropped. */
  private reading: { frame: ScreenFrame; sinceMs: number } | undefined;
  /** The picture last seen to change, and since when it is the same. */
  private picture: { data: Uint8Array; sinceMs: number } | undefined;
  private frozen = false;
  private captureMs = 0;
  /** Undefined until the system could list the programs. */
  private running: GameApp[] | undefined;
  /** Zwift has a ride open, and its rider last moved then. */
  private zwiftOpen = false;
  private zwiftMovedMs = 0;
  private lastValueMs = 0;
  private failures = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private ticking = false;
  private lastSent = "";
  last: ScreenReading | undefined;

  constructor(private readonly deps: ScreenReaderDeps) {}

  start(): void {
    this.timer ??= setInterval(() => void this.tick(), TICK_MS);
    void this.tick();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.stopCapture();
  }

  status(): ScreenStatus {
    const game = this.named;
    // Zwift needs no window, even while that of another game is looked at.
    const state = game === "zwift" && MISSING.includes(this.state) ? "idle" : this.state;
    return {
      ...(game && { game }),
      state,
      ...(this.percent !== undefined && { percent: this.percent }),
      ...(state === "download-failed" && { downloadError: this.downloadError }),
    };
  }

  /** Another game is looked at without a word, and named once it gives numbers: the name does not change back and forth. */
  private get named(): GameApp | undefined {
    return this.capture && this.state === "reading" ? this.capture.game : this.game;
  }

  /** Kept from one window to the next of the same game: it goes full screen in another one, the ride goes on. */
  private get tracker(): Pick<ScreenTracker, "add"> | undefined {
    // A picture still being read when the capture changed shows the window before.
    if (!this.capture || (this.reading && this.reading.sinceMs < this.captureMs)) return undefined;
    const tracker = (this.trackers[this.capture.game] ??= new ScreenTracker(this.capture.game));
    if (this.capture.game === this.game) return tracker;
    // Left open, another game may still show an old ride: it counts once its rider moves. So does one at its start,
    // where nobody moves yet, unless a ride is open in Zwift too.
    return {
      add: (read, atMs) => {
        const kept = tracker.add(read, atMs);
        const starting = (kept?.distanceM ?? Infinity) <= AT_START_M && !(this.game === "zwift" && this.zwiftOpen);
        return kept?.speedKmh || starting ? kept : undefined;
      },
    };
  }

  /** Whether a game is open, undefined as long as the system could not say. */
  runs(game: GameApp): boolean | undefined {
    return this.running?.includes(game);
  }

  get capturing(): boolean {
    return this.capture !== undefined;
  }

  /** Capture to start again after the page was reloaded. */
  get request(): ScreenCaptureRequest | undefined {
    return this.capture;
  }

  /** Looks for the running game and starts or stops the capture; also called when a setting changes. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const programs = await this.deps.programs();
      if (programs) this.choose(runningGames(programs));
      await this.follow();
    } finally {
      this.ticking = false;
      this.publish();
    }
  }

  private choose(running: GameApp[]): void {
    // Numbers were found in the other game open: it is the one followed from now on.
    this.game = this.named;
    const zwift = this.deps.zwift?.();
    this.zwiftOpen = zwift?.open === true;
    if (zwift?.moving) this.zwiftMovedMs = Date.now();
    const speedKmh = this.last && Date.now() - this.last.atMs <= LOST_MS ? (this.last.speedKmh ?? 0) : 0;
    const game = chooseGame(running, {
      ...(this.game && { current: this.game }),
      ...(this.running && { before: this.running }),
      moving: (g) => (g === "zwift" ? zwift?.moving === true : g === this.game && speedKmh > 0),
      zwiftOpen: this.zwiftOpen,
    });
    this.running = running;
    if (game === this.game) return;
    this.game = game;
    this.stopCapture();
    this.trackers = {};
    this.picture = undefined;
    this.frozen = false;
  }

  private async follow(): Promise<void> {
    if (this.state === "downloading") return;
    if (!this.deps.enabled()) {
      // Turning it off and on again is how a rider retries.
      this.failures = 0;
      return this.pause("idle");
    }
    if (!this.deps.addonPath || this.failures >= MAX_FAILURES) return this.pause("unavailable");
    this.modelReady ||= await (this.deps.installed ?? ((dir) => isModelInstalled(dir, SCREEN_MODEL)))(this.deps.modelDir);
    if (!this.modelReady) return this.pause(this.state === "download-failed" ? "download-failed" : "needs-model");
    if (this.candidates.length === 0) return this.pause("idle");
    if (!this.deps.permitted()) return this.pause("needs-permission");
    if (this.capture) {
      if (this.capture.pictures !== this.deps.pictures()) this.setCapture({ ...this.capture, pictures: this.deps.pictures() });
      if (this.stuck()) return this.workerFailed();
      if (Date.now() - this.lastValueMs > LOST_MS) {
        this.state = "searching";
        this.last = undefined;
        await this.lookAgain(this.capture);
      }
      return;
    }
    const [window] = await this.windows();
    // The window of the game just ridden comes back, in full screen or once started again: the other game can wait.
    if (!window || (window.game !== this.game && Date.now() - this.lastValueMs <= TRY_MS)) return this.pause("no-window");
    // Without a window, a game left in the background is not the one ridden.
    if (this.game !== "zwift") this.game = window.game;
    this.state = "searching";
    this.startWorker(this.deps.addonPath);
    this.look(window);
  }

  /** The games whose window may show the rider's numbers: the one followed, then the other one open. */
  private get candidates(): ScreenGame[] {
    // Zwift says by itself that its rider moves. Left standing still, it may have been left for another game.
    if (this.game === "zwift" && Date.now() - this.zwiftMovedMs <= TRY_MS) return [];
    return [this.game, ...(this.running ?? []).filter((game) => game !== this.game)].filter(readOnScreen);
  }

  private async windows(): Promise<GameWindow[]> {
    const windows = await this.deps.windows();
    return this.candidates.flatMap((game) => gameWindows(windows, game).map(({ id }) => ({ id, game })));
  }

  private look({ id, game }: GameWindow): void {
    this.setCapture({ sourceId: id, game, region: HUD_REGION[game], pictures: this.deps.pictures() });
  }

  /**
   * The numbers are not found: the game may have drawn them in another window, or stopped drawing in this one. Or the
   * rider is in the other game open, looked at in turn.
   */
  private async lookAgain(capture: ScreenCaptureRequest): Promise<void> {
    const windows = await this.windows();
    if (this.capture !== capture) return;
    const now = Date.now();
    const at = windows.findIndex((w) => w.id === capture.sourceId);
    const next = windows[(at + 1) % windows.length];
    const sameGame = next?.game === capture.game;
    const tried = now - (sameGame ? this.captureMs : Math.max(this.captureMs, this.lastValueMs)) > TRY_MS;
    const silent = now - Math.max(this.captureMs, this.picture?.sinceMs ?? 0) > TRY_MS;
    if (next && next.id !== capture.sourceId && ((sameGame && at < 0) || tried)) this.look(next);
    else if (silent && at >= 0) this.setCapture({ ...capture });
    else if (silent) this.pause("no-window");
  }

  private stuck(): boolean {
    const now = Date.now();
    if (this.reading) return now - this.reading.sinceMs > READ_LIMIT_MS;
    return this.worker !== undefined && !this.worker.ready && now - this.worker.startedMs > START_LIMIT_MS;
  }

  private workerFailed(): void {
    this.failures++;
    this.pause(this.failures >= MAX_FAILURES ? "unavailable" : "searching");
  }

  private pause(state: ScreenState): void {
    this.state = state;
    this.stopCapture();
  }

  private setCapture(request: ScreenCaptureRequest | undefined): void {
    this.capture = request;
    this.captureMs = Date.now();
    this.deps.onCapture(request);
  }

  private stopCapture(): void {
    if (this.capture) this.setCapture(undefined);
    this.reading = undefined;
    this.last = undefined;
    const { worker } = this;
    this.worker = undefined;
    worker?.handle.kill();
  }

  /** The window was closed or cannot be captured: the next tick looks for it again. */
  captureEnded(): void {
    if (!this.capture) return;
    this.pause(this.capture.game === this.named ? "no-window" : "searching");
    this.publish();
  }

  frame(frame: ScreenFrame): void {
    if (!this.capture) return;
    this.watchPicture(frame);
    if (this.frozen || !this.worker?.ready || this.reading) return;
    this.reading = { frame, sinceMs: Date.now() };
    this.worker.handle.postMessage({ type: "read", game: this.capture.game, width: frame.width, height: frame.height, data: frame.data });
  }

  private watchPicture({ data }: ScreenFrame): void {
    const now = Date.now();
    if (!this.picture || Buffer.compare(this.picture.data, data) !== 0) {
      this.picture = { data, sinceMs: now };
      this.frozen = false;
    } else if (now - this.picture.sinceMs > FROZEN_MS && (this.last?.speedKmh ?? 0) > 0) this.frozen = true;
  }

  private startWorker(addonPath: string): void {
    const handle = this.deps.fork();
    const worker = { handle, ready: false, startedMs: Date.now() };
    this.worker = worker;
    const failed = () => {
      if (this.worker !== worker) return;
      this.workerFailed();
      this.publish();
    };
    handle.onExit(failed);
    handle.onMessage((message) => {
      if (this.worker !== worker) return;
      if (message.type === "ready") worker.ready = true;
      else if (message.type === "tokens") this.onTokens(message.tokens);
      else failed();
    });
    handle.postMessage({ type: "init", addonPath, modelDir: this.deps.modelDir });
  }

  private onTokens(tokens: readonly Token[]): void {
    const { capture, tracker } = this;
    const frame = this.reading?.frame;
    this.reading = undefined;
    if (!frame || !capture || !tracker) return;
    this.failures = 0;
    const { x, y, w, h } = capture.region;
    // The layout is described in fractions of the whole window.
    const read = readDisplay(capture.game, tokens.map((t) => ({ ...t, x: x + t.x * w, y: y + t.y * h, w: t.w * w, h: t.h * h })));
    const kept = tracker.add(read, frame.atMs);
    this.deps.onRead?.(frame, read, kept);
    this.last = kept;
    if (!kept) return;
    this.lastValueMs = Date.now();
    this.state = "reading";
    this.deps.onReading(kept);
    this.publish();
  }

  /** Downloads the reader (about 13 MB), once the rider asked for it. */
  async download(): Promise<ScreenStatus> {
    if (this.state === "downloading") return this.status();
    this.state = "downloading";
    this.percent = 0;
    this.publish();
    const download = this.deps.download ?? ((dir, onProgress) => downloadModel(dir, SCREEN_MODEL, { onProgress }));
    const result = await download(this.deps.modelDir, (percent) => {
      this.percent = percent;
      this.publish();
    });
    this.percent = undefined;
    this.modelReady = result.ok;
    if (!result.ok) this.downloadError = result.error;
    this.state = result.ok ? "idle" : "download-failed";
    await this.tick();
    return this.status();
  }

  private publish(): void {
    const status = this.status();
    const key = JSON.stringify(status);
    if (key === this.lastSent) return;
    this.lastSent = key;
    this.deps.onStatus(status);
  }
}
