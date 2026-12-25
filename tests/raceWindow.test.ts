import type { MenuItemConstructorOptions, Rectangle } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appMenu } from "../app/main/platform";
import { boundsForPage, RACE_EXPANDED_SIZE, RACE_SIZE, RaceWindow, type WindowHost } from "../app/main/raceWindow";
import { setLanguage } from "../app/shared/i18n";

const WORK_AREA: Rectangle = { x: 0, y: 0, width: 1920, height: 1040 };

/** A window with the frame Windows draws, which keeps its size while it is maximized, as measured on Windows. */
class FakeWindow implements WindowHost {
  bounds: Rectangle = { x: 100, y: 80, width: 1060, height: 790 };
  maximized = false;
  /** What Windows did of the last request, which Electron takes for granted. */
  onTop = true;
  minimized = false;
  visible = true;
  destroyed = false;
  refused = false;
  raised = 0;
  constructor(private readonly frame = { side: 8, top: 31, bottom: 8 }) {}
  getBounds() {
    return this.maximized ? { x: -8, y: -8, width: WORK_AREA.width + 16, height: WORK_AREA.height + 16 } : { ...this.bounds };
  }
  getNormalBounds() {
    return { ...this.bounds };
  }
  getContentBounds() {
    const b = this.getBounds();
    const { side, top, bottom } = this.frame;
    return { x: b.x + side, y: b.y + top, width: b.width - 2 * side, height: b.height - top - bottom };
  }
  setBounds(bounds: Rectangle) {
    if (!this.maximized) this.bounds = { ...bounds };
  }
  isMaximized = () => this.maximized;
  maximize = () => void (this.maximized = true);
  unmaximize = () => void (this.maximized = false);
  isDestroyed = () => this.destroyed;
  isAlwaysOnTop = () => this.onTop;
  setAlwaysOnTop(on: boolean) {
    // The request counts only once the former one was taken back.
    if (!on) this.refused = false;
    this.onTop = on && !this.refused;
  }
  isMinimized = () => this.minimized;
  isVisible = () => this.visible;
  moveTop = () => void (this.raised += 1);
}

const page = (win: FakeWindow) => {
  const { width, height } = win.getContentBounds();
  return { width, height };
};

describe("race window", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("gives the page its whole size, whatever frame the system draws", () => {
    for (const win of [new FakeWindow(), new FakeWindow({ side: 0, top: 0, bottom: 0 })]) {
      const race = new RaceWindow(win, () => WORK_AREA, "win32");
      race.enter();
      expect(page(win)).toEqual(RACE_SIZE);
      expect(win.bounds).toMatchObject({ x: 100, y: 80 });
      race.leave();
      expect(win.bounds).toEqual({ x: 100, y: 80, width: 1060, height: 790 });
    }
  });

  it("shrinks a maximized window, and maximizes it again after the race", () => {
    const win = new FakeWindow();
    win.maximized = true;
    const race = new RaceWindow(win, () => WORK_AREA, "win32");
    race.enter();
    expect(win.maximized).toBe(false);
    expect(page(win)).toEqual(RACE_SIZE);
    race.leave();
    expect(win.maximized).toBe(true);
    expect(win.bounds).toEqual({ x: 100, y: 80, width: 1060, height: 790 });
  });

  it("widens inside the screen and goes back to its place, unless the rider moved it", () => {
    const win = new FakeWindow();
    const race = new RaceWindow(win, () => WORK_AREA, "win32");
    race.enter();
    win.bounds.x = 1500;
    race.widen(true);
    expect(page(win)).toEqual(RACE_EXPANDED_SIZE);
    expect(win.bounds.x + win.bounds.width).toBe(WORK_AREA.width);
    race.widen(false);
    expect(page(win)).toEqual(RACE_SIZE);
    expect(win.bounds.x).toBe(1500);

    race.widen(true);
    win.bounds.x = 300;
    race.widen(false);
    expect(win.bounds.x).toBe(300);
    race.leave();
  });

  it("does nothing outside a race, and keeps the first size when the race starts twice", () => {
    const win = new FakeWindow();
    const race = new RaceWindow(win, () => WORK_AREA, "win32");
    race.widen(true);
    race.leave();
    expect(win.bounds.width).toBe(1060);
    race.enter();
    race.enter();
    race.leave();
    expect(win.bounds.width).toBe(1060);
  });

  it("goes back in front of a game that puts itself on top (Windows)", () => {
    const win = new FakeWindow();
    const race = new RaceWindow(win, () => WORK_AREA, "win32");
    race.enter();
    vi.advanceTimersByTime(4000);
    expect(win.raised).toBe(3);
    // Put away by the rider: left alone.
    win.minimized = true;
    vi.advanceTimersByTime(4000);
    win.minimized = false;
    win.visible = false;
    vi.advanceTimersByTime(4000);
    expect(win.raised).toBe(3);
    win.visible = true;
    race.leave();
    vi.advanceTimersByTime(4000);
    expect(win.raised).toBe(3);

    race.enter();
    win.destroyed = true;
    vi.advanceTimersByTime(2000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("asks again to stay on top when Windows ignored it because the game was in front", () => {
    const win = new FakeWindow();
    win.onTop = false;
    win.refused = true;
    win.setAlwaysOnTop(true);
    expect(win.onTop).toBe(false);
    const race = new RaceWindow(win, () => WORK_AREA, "win32");
    race.enter();
    expect(win.onTop).toBe(true);
    win.onTop = false;
    vi.advanceTimersByTime(2000);
    expect(win.onTop).toBe(true);
    race.leave();
  });

  it("leaves the order of the windows to macOS", () => {
    const race = new RaceWindow(new FakeWindow(), () => WORK_AREA, "darwin");
    race.enter();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("fits a small screen, on its side of the desk", () => {
    const frame = { width: 16, height: 39 };
    // A laptop at 150 %, then a second screen on the left.
    expect(boundsForPage({ x: 1000, y: 200 }, RACE_SIZE, frame, { x: 0, y: 0, width: 1280, height: 672 })).toEqual({ x: 912, y: 0, width: 368, height: 672 });
    expect(boundsForPage({ x: -2000, y: 50 }, RACE_SIZE, frame, { x: -1920, y: 0, width: 1920, height: 1040 })).toEqual({ x: -1920, y: 50, width: 368, height: 703 });
  });
});

describe("menu", () => {
  const rolesOf = (platform: NodeJS.Platform) =>
    appMenu(platform).flatMap((item) => (Array.isArray(item.submenu) ? item.submenu.map((entry) => entry.role) : []));

  it("holds no key that ends a race on Windows and Linux", () => {
    for (const platform of ["win32", "linux"] as const) expect(rolesOf(platform)).toEqual(["zoomIn", "zoomOut", "resetZoom"]);
  });

  it("follows the language of the rider on macOS", () => {
    // An item without a label of its own would get Electron's, in English.
    const labels = (items: MenuItemConstructorOptions[]): (string | undefined)[] =>
      items.flatMap((item) => (item.type === "separator" ? [] : [item.label, ...(Array.isArray(item.submenu) ? labels(item.submenu) : [])]));
    const english = labels(appMenu("darwin"));
    setLanguage("fr");
    const french = labels(appMenu("darwin"));
    setLanguage("en");
    expect(french).toContain("Quitter Borduro");
    expect(french.filter((label, i) => label === undefined || label === english[i])).toEqual(["Borduro", "Services", "Substitutions"]);
  });
});
