import { runningGame, gameWindow, type GameApp } from "../../src/game/running";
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
  programs: () => Promise<string[]>;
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

const readOnScreen = (game: GameApp | undefined): game is ScreenGame => game === "rouvy" || game === "mywhoosh";

export class ScreenReader {
  private game: GameApp | undefined;
  private state: ScreenState = "idle";
  private percent: number | undefined;
  private modelReady = false;
  private capture: ScreenCaptureRequest | undefined;
  private tracker: ScreenTracker | undefined;
  private worker: { handle: ScreenWorkerHandle; ready: boolean } | undefined;
  /** The picture being read: one at a time, those that come meanwhile are dropped. */
  private reading: ScreenFrame | undefined;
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
    return { ...(this.game && { game: this.game }), state: this.state, ...(this.percent !== undefined && { percent: this.percent }) };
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
      const game = runningGame(await this.deps.programs(), this.game);
      if (game !== this.game) {
        this.game = game;
        this.stopCapture();
      }
      await this.follow();
    } finally {
      this.ticking = false;
      this.publish();
    }
  }

  private async follow(): Promise<void> {
    if (this.state === "downloading") return;
    if (!this.deps.enabled()) return this.pause("idle");
    if (!this.deps.addonPath || this.failures >= MAX_FAILURES) return this.pause("unavailable");
    this.modelReady ||= await (this.deps.installed ?? ((dir) => isModelInstalled(dir, SCREEN_MODEL)))(this.deps.modelDir);
    if (!this.modelReady) return this.pause(this.state === "download-failed" ? "download-failed" : "needs-model");
    if (!readOnScreen(this.game)) return this.pause("idle");
    if (!this.deps.permitted()) return this.pause("needs-permission");
    if (this.capture) {
      if (this.capture.pictures !== this.deps.pictures()) this.setCapture({ ...this.capture, pictures: this.deps.pictures() });
      if (Date.now() - this.lastValueMs > LOST_MS) this.state = "searching";
      return;
    }
    const window = gameWindow(await this.deps.windows(), this.game);
    if (!window) return this.pause("no-window");
    this.tracker = new ScreenTracker(this.game);
    this.state = "searching";
    this.startWorker(this.deps.addonPath);
    this.setCapture({ sourceId: window.id, game: this.game, region: HUD_REGION[this.game], pictures: this.deps.pictures() });
  }

  private pause(state: ScreenState): void {
    this.state = state;
    this.stopCapture();
  }

  private setCapture(request: ScreenCaptureRequest | undefined): void {
    this.capture = request;
    this.deps.onCapture(request);
  }

  private stopCapture(): void {
    if (this.capture) this.setCapture(undefined);
    this.tracker = undefined;
    this.reading = undefined;
    this.last = undefined;
    const { worker } = this;
    this.worker = undefined;
    worker?.handle.kill();
  }

  /** The window was closed or cannot be captured: the next tick looks for it again. */
  captureEnded(): void {
    if (!this.capture) return;
    this.pause("no-window");
    this.publish();
  }

  frame(frame: ScreenFrame): void {
    if (!this.capture || !this.worker?.ready || this.reading) return;
    this.reading = frame;
    this.worker.handle.postMessage({ type: "read", game: this.capture.game, width: frame.width, height: frame.height, data: frame.data });
  }

  private startWorker(addonPath: string): void {
    const handle = this.deps.fork();
    const worker = { handle, ready: false };
    this.worker = worker;
    const failed = () => {
      if (this.worker !== worker) return;
      this.failures++;
      this.pause(this.failures >= MAX_FAILURES ? "unavailable" : "searching");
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
    const { reading: frame, capture, tracker } = this;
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
