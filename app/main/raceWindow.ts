import type { Rectangle, Size } from "electron";

/** Sizes of the race window, for the page inside it: the title bar and the borders of Windows come on top. */
export const RACE_SIZE: Size = { width: 352, height: 664 };
export const RACE_EXPANDED_SIZE: Size = { width: 940, height: 664 };
/** How often the race window is put back in front of the game (Windows). */
const KEEP_IN_FRONT_MS = 2000;

/** The part of an Electron BrowserWindow used here. */
export interface WindowHost {
  getBounds(): Rectangle;
  getContentBounds(): Rectangle;
  getNormalBounds(): Rectangle;
  setBounds(bounds: Rectangle, animate?: boolean): void;
  isMaximized(): boolean;
  maximize(): void;
  unmaximize(): void;
  isDestroyed(): boolean;
  isAlwaysOnTop(): boolean;
  setAlwaysOnTop(on: boolean, level?: "screen-saver"): void;
  isMinimized(): boolean;
  isVisible(): boolean;
  moveTop(): void;
}

/**
 * Bounds of a window whose page is `page` large, from the top left corner of `at`. It stays inside the work area
 * (the screen without the taskbar): moved back first, and only then made smaller than asked.
 */
export function boundsForPage(at: { x: number; y: number }, page: Size, frame: Size, workArea: Rectangle): Rectangle {
  const width = Math.min(page.width + frame.width, workArea.width);
  const height = Math.min(page.height + frame.height, workArea.height);
  return {
    x: Math.max(workArea.x, Math.min(at.x, workArea.x + workArea.width - width)),
    y: Math.max(workArea.y, Math.min(at.y, workArea.y + workArea.height - height)),
    width,
    height,
  };
}

/** The app's window made small for the race, and given back its size and place afterwards. */
export class RaceWindow {
  private before: { bounds: Rectangle; maximized: boolean } | undefined;
  /** Where the window stood before it was widened, and where widening it put it. */
  private widened: { from: Rectangle; to: Rectangle } | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly win: WindowHost,
    private readonly workAreaOf: (bounds: Rectangle) => Rectangle,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  enter(): void {
    if (this.before) return;
    // Windows ignores a new size while the window is maximized: the race window would cover the whole game.
    const maximized = this.platform !== "darwin" && this.win.isMaximized();
    const bounds = maximized ? this.win.getNormalBounds() : this.win.getBounds();
    if (maximized) this.win.unmaximize();
    this.before = { bounds, maximized };
    this.resize(bounds, RACE_SIZE);
    if (this.platform !== "win32") return;
    this.keepInFront();
    this.timer = setInterval(() => this.keepInFront(), KEEP_IN_FRONT_MS);
  }

  leave(): void {
    this.stop();
    const { before } = this;
    this.before = undefined;
    this.widened = undefined;
    if (!before) return;
    this.win.setBounds(before.bounds, true);
    if (before.maximized) this.win.maximize();
  }

  /** Makes room for the riders and data panel beside the race, then takes it back. */
  widen(on: boolean): void {
    if (!this.before) return;
    const from = this.win.getBounds();
    if (on) {
      this.widened = { from, to: this.resize(from, RACE_EXPANDED_SIZE) };
      return;
    }
    // Moved to the left to fit on the screen: back where it was, unless the rider has moved it since.
    const { widened } = this;
    this.widened = undefined;
    const still = widened && widened.to.x === from.x && widened.to.y === from.y;
    this.resize(still ? widened.from : from, RACE_SIZE);
  }

  /** The window is closed. */
  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private resize(at: Rectangle, page: Size): Rectangle {
    const outer = this.win.getBounds();
    const content = this.win.getContentBounds();
    const frame = { width: Math.max(0, outer.width - content.width), height: Math.max(0, outer.height - content.height) };
    const bounds = boundsForPage(at, page, frame, this.workAreaOf(at));
    this.win.setBounds(bounds, true);
    return bounds;
  }

  /**
   * On Windows, a window that is "always on top" can still end up behind a full-screen game. The system ignores the
   * request while the game is in front, until it is taken back and made again; and a game that puts itself on top too
   * goes above. Neither step takes the keyboard from the game.
   */
  private keepInFront(): void {
    const { win } = this;
    if (win.isDestroyed()) return this.stop();
    if (!win.isAlwaysOnTop()) {
      win.setAlwaysOnTop(false);
      win.setAlwaysOnTop(true, "screen-saver");
    }
    if (!win.isMinimized() && win.isVisible()) win.moveTop();
  }
}
