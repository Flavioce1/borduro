import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePrograms, windowsProgram } from "../app/main/gameProcess";
import { ScreenReader, type ScreenReaderDeps, type ScreenWorkerReply } from "../app/main/screenReader";
import { ScreenTrial } from "../app/main/screenTrial";
import type { DownloadResult } from "../app/main/voiceModel";
import { RaceEngine } from "../app/renderer/src/race/engine";
import type { RaceInProgress } from "../app/shared/api";
import type { ScreenCaptureRequest, ScreenStatus } from "../app/shared/screen";
import { setLanguage } from "../app/shared/i18n";
import { normalizeSettings } from "../app/shared/settings";
import type { CriticalPowerModel } from "../src/engine/criticalPower";
import { chooseGame, gameWindows, runningGames, type GameApp } from "../src/game/running";
import type { GameProgress } from "../src/race/gameProgress";
import type { RivalsSnapshot } from "../src/rivals/types";
import { HUD_REGION, type ScreenGame } from "../src/screen/display";
import type { Token } from "../src/screen/ocr";
import type { ScreenReading } from "../src/screen/tracker";

describe("which game is running", () => {
  const runningGame = (programs: string[]) => chooseGame(runningGames(programs));

  it("knows each app from its program, on macOS and Windows", () => {
    expect(runningGame(["/sbin/launchd", "/Applications/Zwift.app/Contents/MacOS/ZwiftAppSilicon"])).toBe("zwift");
    expect(runningGame(["/Applications/ROUVY.app/Contents/MacOS/ROUVY"])).toBe("rouvy");
    expect(runningGame(["MyWhoosh.exe"])).toBe("mywhoosh");
    expect(runningGame(["C:\\Games\\MyWhoosh-Win64-Shipping.exe"])).toBe("mywhoosh");
  });

  it("ignores launchers and helpers left open", () => {
    expect(runningGame(["ZwiftLauncher.exe", "ROUVY Helper (Renderer)", "/usr/bin/less"])).toBeUndefined();
  });

  it("knows a Mac app whose program bears another name, not the helpers inside it", () => {
    expect(runningGame(["/Applications/ROUVY.app/Contents/MacOS/Player"])).toBe("rouvy");
    expect(runningGame(["/Applications/ROUVY.app/Contents/Frameworks/ROUVY Helper.app/Contents/MacOS/ROUVY Helper", "/Applications/MyWhoosh.app/Contents/MacOS/CrashReportClient"])).toBeUndefined();
    expect(runningGame(["/Applications/Zwift.app/Contents/MacOS/Zwift"])).toBeUndefined();
  });

  describe("with two games open", () => {
    const both: GameApp[] = ["zwift", "mywhoosh"];
    const moves = (...games: GameApp[]) => (game: GameApp) => games.includes(game);

    it("keeps the one followed, until it is closed", () => {
      expect(chooseGame(both, { current: "mywhoosh", before: both })).toBe("mywhoosh");
      expect(chooseGame(both, { current: "zwift", before: both })).toBe("zwift");
      expect(chooseGame(["zwift"], { current: "mywhoosh", before: both })).toBe("zwift");
    });

    it("goes to the one just opened, unless the rider is moving in the other", () => {
      expect(chooseGame(both, { current: "zwift", before: ["zwift"] })).toBe("mywhoosh");
      expect(chooseGame(both, { current: "zwift", before: ["zwift"], moving: moves("zwift") })).toBe("zwift");
    });

    it("goes to the one where the rider moves", () => {
      expect(chooseGame(both, { current: "mywhoosh", before: both, moving: moves("zwift") })).toBe("zwift");
      expect(chooseGame(both, { current: "mywhoosh", before: both, moving: moves("zwift", "mywhoosh") })).toBe("mywhoosh");
    });

    it("starts with Zwift only when a ride is open in it", () => {
      expect(chooseGame(both)).toBe("mywhoosh");
      expect(chooseGame(both, { zwiftOpen: true })).toBe("zwift");
      expect(chooseGame(["zwift"])).toBe("zwift");
    });
  });

  it("reads the system's list of programs", () => {
    expect(parsePrograms('"ZwiftApp.exe","1234","Console","1","900 K"\r\n"x.exe","2","Console","1","9 K"\r\n', "win32")).toEqual(["ZwiftApp.exe", "x.exe"]);
    expect(parsePrograms("/sbin/launchd\n  MyWhoosh\n\n", "darwin")).toEqual(["/sbin/launchd", "MyWhoosh"]);
  });

  it("starts the programs of Windows by their full path", () => {
    vi.stubEnv("SystemRoot", "D:\\Win");
    expect(windowsProgram("tasklist.exe")).toBe("D:\\Win\\System32\\tasklist.exe");
    vi.stubEnv("SystemRoot", "");
    expect(windowsProgram("tasklist.exe")).toBe("C:\\Windows\\System32\\tasklist.exe");
    vi.unstubAllEnvs();
  });

  it("picks the game's window, not a web page about it", () => {
    const windows = [{ name: "MyWhoosh terms of service - Browser" }, { name: "MyWhoosh" }, { name: "Rouvy | Indoor cycling" }];
    expect(gameWindows(windows, "mywhoosh")[0]?.name).toBe("MyWhoosh");
    expect(gameWindows(windows, "rouvy")).toEqual([]);
  });
});

const FIELDS = [undefined, "hr", "powerW", "cadence", undefined, undefined, "distanceKm", undefined] as const;
/** The five numbers of MyWhoosh, placed in the part of the window that is captured. */
const hud = (km: string, kmh = "34"): Token[] => {
  const r = HUD_REGION.mywhoosh;
  return ([["01:05", 419, 42, 55, 45], ["106", 352, 101, 33, 43], ["155", 424, 101, 40, 45], ["88", 525, 97, 21, 51], [kmh, 369, 174, 14, 32], ["km/h", 383, 174, 29, 32], [km, 492, 175, 31, 31], ["km", 528, 175, 14, 31]] as const)
    .map(([text, x, y, w, h], i) => ({ text, score: 0.99, ...(FIELDS[i] && { field: FIELDS[i] }), x: (x / 1000 - r.x) / r.w, y: (y / 1000 - r.y) / r.h, w: w / 1000 / r.w, h: h / 1000 / r.h }));
};
/** The speed of Rouvy, and its two distances: ridden, then the route's. */
const rouvyHud = (km: string, kmh = "34.2"): Token[] => {
  const r = HUD_REGION.rouvy;
  return ([[kmh, 42, 909, 35, 35], ["KM/H", 54, 941, 25, 23], [km, 365, 935, 26, 26], ["km", 396, 935, 17, 26], ["14.52", 442, 935, 36, 26], ["km", 484, 935, 14, 26]] as const)
    .map(([text, x, y, w, h]) => ({ text, score: 0.99, x: (x / 1000 - r.x) / r.w, y: (y / 1000 - r.y) / r.h, w: w / 1000 / r.w, h: h / 1000 / r.h }));
};
const frame = (atMs: number) => ({ width: 64, height: 32, data: new Uint8Array(64 * 32 * 4), atMs });

describe("reading the screen of the running game", () => {
  beforeEach(() => vi.useFakeTimers({ now: 1_800_000_000_000 }));
  afterEach(() => vi.useRealTimers());

  function setup(over: Partial<ScreenReaderDeps> = {}) {
    const statuses: ScreenStatus[] = [];
    const captures: (ScreenCaptureRequest | undefined)[] = [];
    const readings: ScreenReading[] = [];
    const workers: { reply: (m: ScreenWorkerReply) => void; exit: () => void; asked: number; killed: boolean }[] = [];
    const reader = new ScreenReader({
      modelDir: "/none",
      addonPath: "/ort",
      enabled: () => true,
      pictures: () => false,
      programs: async () => ["MyWhoosh"],
      windows: async () => [{ id: "window:7", name: "MyWhoosh" }],
      permitted: () => true,
      installed: async () => true,
      fork: () => {
        const worker = { reply: (_: ScreenWorkerReply) => {}, exit: () => {}, asked: 0, killed: false };
        workers.push(worker);
        return {
          postMessage: (m) => { if (m.type === "read") worker.asked++; },
          onMessage: (cb) => { worker.reply = cb; },
          onExit: (cb) => { worker.exit = cb; },
          kill: () => { worker.killed = true; },
        };
      },
      onStatus: (s) => statuses.push(s),
      onCapture: (c) => captures.push(c),
      onReading: (r) => readings.push(r),
      ...over,
    });
    const show = (km: string) => {
      vi.advanceTimersByTime(1000);
      reader.frame(frame(Date.now()));
      workers.at(-1)!.reply({ type: "tokens", tokens: hud(km) });
    };
    return { reader, statuses, captures, readings, workers, show };
  }

  it("captures only the part of the window with the numbers, and gives them as the game writes them", async () => {
    const s = setup();
    await s.reader.tick();
    expect(s.captures).toEqual([{ sourceId: "window:7", game: "mywhoosh", region: HUD_REGION.mywhoosh, pictures: false }]);
    s.workers[0]!.reply({ type: "ready" });
    s.show("24.8");
    s.show("24.8");
    expect(s.readings.at(-1)).toMatchObject({ game: "mywhoosh", distanceM: 24_800, distanceDecimals: 1, speedKmh: 34, powerW: 155, hr: 106, cadence: 88 });
    expect(s.reader.status()).toEqual({ game: "mywhoosh", state: "reading" });
  });

  it("detects the game but captures nothing until the rider turns the reading on", async () => {
    const s = setup({ enabled: () => false });
    await s.reader.tick();
    expect(s.reader.status()).toEqual({ game: "mywhoosh", state: "idle" });
    expect(s.captures).toEqual([]);
    expect(s.workers).toHaveLength(0);
  });

  it("never captures Zwift, which is read from its files", async () => {
    const s = setup({ programs: async () => ["ZwiftAppSilicon"] });
    await s.reader.tick();
    expect(s.reader.status()).toEqual({ game: "zwift", state: "idle" });
    expect(s.captures).toEqual([]);
  });

  it("says what is missing: the reader, the permission, the window", async () => {
    for (const [over, state] of [
      [{ installed: async () => false }, "needs-model"],
      [{ permitted: () => false }, "needs-permission"],
      [{ windows: async () => [] }, "no-window"],
      [{ addonPath: undefined }, "unavailable"],
    ] as const) {
      const s = setup(over);
      await s.reader.tick();
      expect(s.reader.status().state).toBe(state);
      expect(s.captures).toEqual([]);
    }
  });

  it("says why its download failed, until another one succeeds", async () => {
    const results: DownloadResult[] = [{ ok: false, error: "Check your Internet connection." }, { ok: true }];
    const s = setup({ installed: async () => false, download: async () => results.shift()! });
    await s.reader.download();
    await s.reader.tick();
    expect(s.statuses.at(-1)).toEqual({ game: "mywhoosh", state: "download-failed", downloadError: "Check your Internet connection." });
    expect(await s.reader.download()).toEqual({ game: "mywhoosh", state: "searching" });
  });

  it("drops the pictures that come while one is being read", async () => {
    const s = setup();
    await s.reader.tick();
    s.workers[0]!.reply({ type: "ready" });
    s.reader.frame(frame(1));
    s.reader.frame(frame(2));
    expect(s.workers[0]!.asked).toBe(1);
  });

  it("stops the capture when the game is closed", async () => {
    let programs = ["MyWhoosh"];
    const s = setup({ programs: async () => programs });
    await s.reader.tick();
    programs = [];
    await s.reader.tick();
    expect(s.captures.at(-1)).toBeUndefined();
    expect(s.workers[0]!.killed).toBe(true);
    expect(s.reader.status()).toEqual({ state: "idle" });
  });

  it("says whether Zwift runs, once the system could list the programs", async () => {
    let programs: string[] | undefined;
    const { reader } = setup({ programs: async () => programs });
    await reader.tick();
    expect(reader.runs("zwift")).toBeUndefined();
    for (const zwift of [true, false]) {
      programs = zwift ? ["ZwiftApp.exe", "MyWhoosh.exe"] : ["MyWhoosh.exe"];
      await reader.tick();
      expect(reader.runs("zwift")).toBe(zwift);
    }
    programs = undefined;
    await reader.tick();
    expect(reader.runs("zwift")).toBe(false);
  });

  it("keeps the game when the system cannot list the programs for a moment", async () => {
    let programs: string[] | undefined = ["MyWhoosh"];
    const s = setup({ programs: async () => programs });
    await s.reader.tick();
    programs = undefined;
    await s.reader.tick();
    expect(s.reader.status().game).toBe("mywhoosh");
    expect(s.captures).toHaveLength(1);
  });

  it("leaves the screen for Zwift once its rider moves there, not while they ride in MyWhoosh", async () => {
    let moving = false;
    const s = setup({ programs: async () => ["ZwiftApp.exe", "MyWhoosh.exe"], zwift: () => ({ moving, open: false }) });
    await s.reader.tick();
    s.workers[0]!.reply({ type: "ready" });
    s.show("24.8");
    s.show("24.8");
    moving = true;
    await s.reader.tick();
    expect(s.reader.status().game).toBe("mywhoosh");
    vi.advanceTimersByTime(10_000);
    await s.reader.tick();
    expect(s.reader.status()).toEqual({ game: "zwift", state: "idle" });
    expect(s.captures.at(-1)).toBeUndefined();
  });

  /** Sends pictures for some seconds, looking for the game as often as the app does. */
  async function run(s: ReturnType<typeof setup>, seconds: number, picture: (second: number) => number, km = "24.8") {
    for (let i = 0; i < seconds; i++) {
      vi.advanceTimersByTime(1000);
      const { asked } = s.workers.at(-1)!;
      s.reader.frame({ ...frame(Date.now()), data: new Uint8Array(64 * 32 * 4).fill(picture(i)) });
      if (s.workers.at(-1)!.asked > asked) s.workers.at(-1)!.reply({ type: "tokens", tokens: hud(km) });
      if (i % 4 === 0) await s.reader.tick();
    }
  }

  it("does not pass a window that is no longer drawn for the game", async () => {
    const s = setup();
    await s.reader.tick();
    s.workers[0]!.reply({ type: "ready" });
    await run(s, 10, (i) => i);
    expect(s.reader.status().state).toBe("reading");
    // The very same picture, still saying 34 km/h.
    await run(s, 60, () => 200);
    expect(s.reader.status().state).toBe("searching");
    expect(s.reader.last).toBeUndefined();
    const read = s.readings.length;
    await run(s, 60, () => 200);
    expect(s.readings).toHaveLength(read);
    // Captured again meanwhile, in case the window only needs that.
    expect(s.captures.length).toBeGreaterThan(1);
    await run(s, 10, (i) => i);
    expect(s.reader.status().state).toBe("reading");
  });

  it("follows the game into another window, and keeps the distance", async () => {
    let windows = [{ id: "window:7", name: "MyWhoosh" }];
    const s = setup({ windows: async () => windows });
    await s.reader.tick();
    s.workers[0]!.reply({ type: "ready" });
    await run(s, 10, (i) => i);
    windows = [{ id: "window:9", name: "MyWhoosh" }];
    vi.advanceTimersByTime(8000);
    await s.reader.tick();
    expect(s.captures.at(-1)?.sourceId).toBe("window:9");
    // The tracker still knows 24.8 km: a first misread picture in the new window is not believed.
    await run(s, 1, () => 1, "248");
    expect(s.readings.at(-1)?.distanceM).not.toBe(248_000);
    await run(s, 2, (i) => i, "24.9");
    expect(s.readings.at(-1)?.distanceM).toBe(24_900);
  });

  it("tries the game's other window when the first holds no number", async () => {
    const s = setup({ windows: async () => [{ id: "window:1", name: "MyWhoosh" }, { id: "window:2", name: "MyWhoosh" }] });
    await s.reader.tick();
    vi.advanceTimersByTime(4000);
    await s.reader.tick();
    expect(s.captures).toHaveLength(1);
    vi.advanceTimersByTime(20_000);
    await s.reader.tick();
    expect(s.captures.at(-1)?.sourceId).toBe("window:2");
  });

  /** Some seconds of the window looked at: each game shows these numbers, or only its menu. */
  async function watch(s: ReturnType<typeof setup>, seconds: number, shown: Partial<Record<ScreenGame, Token[]>>) {
    for (let i = 0; i < seconds; i++) {
      vi.advanceTimersByTime(1000);
      if (i % 4 === 0) await s.reader.tick();
      const worker = s.workers.at(-1);
      const game = s.captures.at(-1)?.game;
      if (!worker || !game) continue;
      worker.reply({ type: "ready" });
      const { asked } = worker;
      s.reader.frame({ ...frame(Date.now()), data: new Uint8Array(64 * 32 * 4).fill(i) });
      if (worker.asked > asked) worker.reply({ type: "tokens", tokens: shown[game] ?? [] });
    }
  }

  describe("with Rouvy and MyWhoosh both open", () => {
    const open = (windows = ["ROUVY", "MyWhoosh"]) =>
      setup({ programs: async () => ["ROUVY.exe", "MyWhoosh.exe"], windows: async () => windows.map((name) => ({ id: name, name })) });

    it("reads the one that has a window", async () => {
      const s = open(["MyWhoosh"]);
      await watch(s, 10, { mywhoosh: hud("24.8") });
      expect(s.statuses).toEqual([{ game: "mywhoosh", state: "searching" }, { game: "mywhoosh", state: "reading" }]);
    });

    it("looks at the other one while the one followed only shows its menu, and names it once it gives numbers", async () => {
      const s = open();
      await watch(s, 40, { mywhoosh: hud("24.8") });
      expect(s.statuses).toEqual([{ game: "rouvy", state: "searching" }, { game: "mywhoosh", state: "reading" }]);
      expect(s.readings.at(-1)).toMatchObject({ game: "mywhoosh", distanceM: 24_800 });
      // The rider goes on in the other one, already open: back to its menu, MyWhoosh says nothing more.
      await watch(s, 40, { rouvy: rouvyHud("8.45") });
      expect(s.reader.status()).toEqual({ game: "rouvy", state: "reading" });
      expect(s.readings.at(-1)).toMatchObject({ game: "rouvy", distanceM: 8450 });
    });

    it("looks at each in turn without changing the name shown, as long as none gives a number", async () => {
      const s = open();
      await watch(s, 300, {});
      expect(s.statuses).toEqual([{ game: "rouvy", state: "searching" }]);
      const looks = s.captures.filter((c) => c !== undefined).map((c) => c.game);
      expect(looks.slice(0, 4)).toEqual(["rouvy", "mywhoosh", "rouvy", "mywhoosh"]);
      // Long enough in each for a slow computer to read it.
      expect(looks.length).toBeLessThan(16);
    });

    it("does not take a picture still being read when the window changed for one of the new window", async () => {
      const s = open();
      await watch(s, 20, {});
      // Rouvy's last picture: read slowly, its words come once MyWhoosh is looked at.
      vi.advanceTimersByTime(1000);
      s.reader.frame({ ...frame(Date.now()), data: new Uint8Array(64 * 32 * 4).fill(99) });
      vi.advanceTimersByTime(1000);
      await s.reader.tick();
      expect(s.captures.at(-1)?.game).toBe("mywhoosh");
      for (let i = 0; i < 3; i++) s.workers[0]!.reply({ type: "tokens", tokens: hud("24.8") });
      expect(s.readings).toEqual([]);
      // The reader itself goes on, it does not have to be loaded again.
      expect(s.workers).toHaveLength(1);
      await watch(s, 4, { mywhoosh: hud("24.8") });
      expect(s.reader.status()).toEqual({ game: "mywhoosh", state: "reading" });
    });

    it("never leaves the one whose numbers are read, and waits for them a while behind its menu", async () => {
      const s = open();
      await watch(s, 40, { mywhoosh: hud("24.8") });
      const { length } = s.captures;
      await watch(s, 300, { mywhoosh: hud("24.8"), rouvy: rouvyHud("8.45") });
      await watch(s, 16, { rouvy: rouvyHud("8.45") });
      await watch(s, 5, { mywhoosh: hud("24.9"), rouvy: rouvyHud("8.45") });
      expect(s.captures).toHaveLength(length);
      expect(s.reader.status()).toEqual({ game: "mywhoosh", state: "reading" });
    });

    it("does not take an old ride left open in the other one for the one being ridden", async () => {
      const programs = ["ROUVY.exe"];
      const s = setup({ programs: async () => programs, windows: async () => ["ROUVY", "MyWhoosh"].map((name) => ({ id: name, name })) });
      const old = rouvyHud("8.45", "0.0");
      await watch(s, 8, { rouvy: old });
      programs.push("MyWhoosh.exe");
      s.readings.length = 0;
      // A minute in its menu, a ride, a menu over the numbers for another minute.
      await watch(s, 60, { rouvy: old });
      expect(s.reader.status()).toEqual({ game: "mywhoosh", state: "searching" });
      await watch(s, 40, { rouvy: old, mywhoosh: hud("0.4") });
      expect(s.reader.status()).toEqual({ game: "mywhoosh", state: "reading" });
      await watch(s, 60, { rouvy: old });
      expect(s.reader.status()).toEqual({ game: "mywhoosh", state: "searching" });
      expect(new Set(s.readings.map((r) => r.game))).toEqual(new Set(["mywhoosh"]));
      // Nobody moves at the start of a ride either: that one is not an old one.
      await watch(s, 40, { rouvy: rouvyHud("0.00", "0.0") });
      expect(s.reader.status()).toEqual({ game: "rouvy", state: "reading" });
    });

    it("waits for the window of the game being ridden to come back, before it goes to the other game", async () => {
      const windows = ["ROUVY", "MyWhoosh"];
      const s = open(windows);
      await watch(s, 40, { mywhoosh: hud("24.8") });
      // Full screen: the window is closed, another one comes.
      windows.pop();
      s.reader.captureEnded();
      await watch(s, 8, {});
      expect(s.reader.status()).toEqual({ game: "mywhoosh", state: "no-window" });
      windows.push("MyWhoosh");
      await watch(s, 10, { mywhoosh: hud("24.9") });
      expect(s.reader.status()).toEqual({ game: "mywhoosh", state: "reading" });
      expect(new Set(s.statuses.slice(2).map((x) => x.game))).toEqual(new Set(["mywhoosh"]));
    });
  });

  describe("with Zwift open next to MyWhoosh", () => {
    /** Zwift was opened last: it is the one followed. */
    async function zwiftOpened(zwift: { moving: boolean; open: boolean }, over: Partial<ScreenReaderDeps> = {}) {
      const programs = ["MyWhoosh.exe"];
      const s = setup({ programs: async () => programs, zwift: () => zwift, ...over });
      await watch(s, 4, {});
      programs.push("ZwiftApp.exe");
      await watch(s, 4, {});
      expect(s.statuses.splice(0).at(-1)).toEqual({ game: "zwift", state: "idle" });
      s.captures.length = 0;
      return s;
    }

    it("reads MyWhoosh once it gives numbers, while Zwift stays in its menu", async () => {
      const s = await zwiftOpened({ moving: false, open: false });
      await watch(s, 60, {});
      // Nothing changes on the start screen as long as MyWhoosh is in its menu too, or in a ride nobody rides any more.
      await watch(s, 60, { mywhoosh: hud("24.8", "0") });
      expect(s.statuses).toEqual([]);
      await watch(s, 8, { mywhoosh: hud("0", "0") });
      expect(s.statuses).toEqual([{ game: "mywhoosh", state: "reading" }]);
    });

    it("waits for the rider to move in MyWhoosh when a ride is open in Zwift, whatever old ride MyWhoosh shows", async () => {
      const s = await zwiftOpened({ moving: false, open: true });
      await watch(s, 60, { mywhoosh: hud("24.8", "0") });
      expect(s.statuses).toEqual([]);
      expect(s.readings).toEqual([]);
      await watch(s, 8, { mywhoosh: hud("24.8", "34") });
      expect(s.statuses).toEqual([{ game: "mywhoosh", state: "reading" }]);
      expect(s.readings.at(-1)).toMatchObject({ game: "mywhoosh", distanceM: 24_800, speedKmh: 34 });
    });

    it("looks at no window while the rider moves in Zwift, nor during a short stop", async () => {
      const zwift = { moving: true, open: true };
      const s = await zwiftOpened(zwift);
      await watch(s, 60, { mywhoosh: hud("24.8") });
      zwift.moving = false;
      await watch(s, 16, { mywhoosh: hud("24.8") });
      expect(s.captures.filter((c) => c !== undefined)).toEqual([]);
      await watch(s, 12, { mywhoosh: hud("24.8", "0") });
      expect(s.captures.at(-1)?.game).toBe("mywhoosh");
      zwift.moving = true;
      await watch(s, 4, { mywhoosh: hud("24.8") });
      expect(s.captures.at(-1)).toBeUndefined();
      expect(s.statuses).toEqual([]);
    });

    it("does not say that something is missing: Zwift needs no window and no permission", async () => {
      for (const over of [{ windows: async () => [] }, { permitted: () => false }]) {
        const s = await zwiftOpened({ moving: false, open: false }, over);
        await watch(s, 30, {});
        expect(s.statuses).toEqual([]);
      }
    });
  });

  it("starts the reader again when it no longer answers", async () => {
    const s = setup();
    await s.reader.tick();
    s.workers[0]!.reply({ type: "ready" });
    s.reader.frame(frame(Date.now()));
    vi.advanceTimersByTime(21_000);
    await s.reader.tick();
    expect(s.workers[0]!.killed).toBe(true);
    await s.reader.tick();
    expect(s.workers).toHaveLength(2);
  });

  it("gives up after the reader crashed three times", async () => {
    let enabled = true;
    const s = setup({ enabled: () => enabled });
    for (let i = 0; i < 3; i++) {
      await s.reader.tick();
      s.workers.at(-1)!.exit();
    }
    await s.reader.tick();
    expect(s.reader.status().state).toBe("unavailable");
    expect(s.workers).toHaveLength(3);
    // Turned off and on again, it gets another chance.
    enabled = false;
    await s.reader.tick();
    enabled = true;
    await s.reader.tick();
    expect(s.workers).toHaveLength(4);
  });
});

describe("test recording", () => {
  it("writes a page with each picture next to the numbers, a doubtful one apart", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "screen-trial-"));
    const trial = new ScreenTrial(root);
    const atMs = Date.UTC(2026, 11, 24, 9, 0, 0);
    trial.add({ ...frame(atMs), jpeg: new Uint8Array([1, 2]) }, { distanceKm: { value: 27.5, decimals: 1 } }, { game: "mywhoosh", atMs, distanceM: 24_800, distanceDecimals: 1 });
    trial.add(frame(atMs + 1000), {}, undefined);
    await trial.flush();
    const files = fs.readdirSync(trial.folder).sort();
    expect(files).toEqual(["2026-12-24T09-00-00.jpg", "index.html"]);
    const page = fs.readFileSync(path.join(trial.folder, "index.html"), "utf8");
    expect(page).toContain("24.8 km<br><small>(27.5)</small>");
    expect(page).toContain("<td>?</td>");
    fs.rmSync(root, { recursive: true });
  });

  it("writes the page in the rider's language, its numbers too", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "screen-trial-"));
    setLanguage("fr");
    try {
      const trial = new ScreenTrial(root);
      const atMs = new Date(2026, 11, 24, 21, 5, 0).getTime();
      trial.add({ ...frame(atMs), jpeg: new Uint8Array([1, 2]) }, { distanceKm: { value: 27.5, decimals: 1 } }, { game: "mywhoosh", atMs, distanceM: 24_800, distanceDecimals: 1, cadence: 88 });
      await trial.flush();
      const page = fs.readFileSync(path.join(trial.folder, "index.html"), "utf8");
      expect(page).toContain('<html lang="fr">');
      expect(page).toContain("24,8 km<br><small>(27,5)</small>");
      expect(page).toContain("88 tr/min");
      expect(page).toContain("<td>21:05:00</td>");
    } finally {
      setLanguage("en");
      fs.rmSync(root, { recursive: true });
    }
  });
});

describe("a race followed on the game's screen", () => {
  const model: CriticalPowerModel = { cp: 250, wPrime: 20_000 };
  let onScreen: (r: ScreenReading) => void;
  let onStatus: (s: ScreenStatus) => void;
  let onRivals: (s: RivalsSnapshot) => void;
  let onGame: (m: { progress: GameProgress }) => void;
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    vi.stubGlobal("window", {
      coach: {
        autosaveRace: async () => undefined,
        onCoachDelta: () => () => undefined,
        onGameProgress: (cb: typeof onGame) => ((onGame = cb), () => undefined),
        onScreenReading: (cb: typeof onScreen) => ((onScreen = cb), () => undefined),
        onScreenStatus: (cb: typeof onStatus) => ((onStatus = cb), () => undefined),
        screenStatus: async () => ({ state: "idle" }),
        onRivals: (cb: typeof onRivals) => ((onRivals = cb), () => undefined),
        onCourse: () => () => undefined,
        getLiveGame: async () => ({}),
      },
    });
  });
  afterEach(() => vi.useRealTimers());
  const race = () => {
    const engine = new RaceEngine(model, 40_000, { kind: "sensors" }, () => undefined);
    engine.start();
    return engine;
  };
  const reading = (over: Partial<ScreenReading> = {}): ScreenReading => ({ game: "mywhoosh", atMs: Date.now(), distanceM: 24_800, distanceDecimals: 1, speedKmh: 36, ...over });

  it("shows the game's own distance, unchanged between two readings", () => {
    const engine = race();
    onScreen(reading());
    expect(engine.doneM()).toBe(24_800);
    vi.advanceTimersByTime(3000);
    expect(engine.doneM()).toBe(24_800);
    // The numbers are no longer read: it moves on at the last speed, and is no longer given as the game's.
    vi.advanceTimersByTime(7000);
    expect(engine.doneM()).toBeCloseTo(24_900);
    expect(engine.onScreen(Date.now())).toBeUndefined();
    engine.stop();
  });

  it("counts the race from the press of Start, or from zero when the ride has just begun", () => {
    const late = race();
    onScreen(reading());
    onScreen(reading({ distanceM: 25_800 }));
    expect(late.progress()?.remainingM).toBeCloseTo(39_000);
    late.stop();
    const early = race();
    onScreen(reading({ distanceM: 200 }));
    expect(early.progress()?.remainingM).toBeCloseTo(39_800);
    early.stop();
  });

  it("starts again from zero when the game does, after the warm-up", () => {
    const engine = race();
    onScreen(reading({ distanceM: 5000 }));
    vi.advanceTimersByTime(1000);
    onScreen(reading({ distanceM: 0, rideStartMs: Date.now() }));
    vi.advanceTimersByTime(1000);
    onScreen(reading({ distanceM: 100, rideStartMs: Date.now() - 1000 }));
    expect(engine.progress()?.remainingM).toBeCloseTo(39_900);
    engine.stop();
  });

  it("leaves the warm-up out of the road kept with the race", () => {
    const engine = race();
    onScreen(reading());
    onScreen(reading({ distanceM: 25_800 }));
    engine.stop();
    expect(engine.doneM()).toBe(25_800);
    expect(engine.journal().road?.distanceM).toBe(1000);
  });

  it("forgets the file of another game", () => {
    const engine = race();
    const zwift = (distanceM: number) => onGame({ progress: { distanceM, speedKmh: 36, trendSpeedKmh: 36, lastSampleMs: Date.now(), rideStartMs: 1 } });
    zwift(12_000);
    onScreen(reading());
    zwift(12_010);
    expect(engine.doneM()).toBe(24_800);
    expect(engine.progress()?.remainingM).toBeCloseTo(40_000);
    engine.stop();
  });

  it("keeps the game of the race when it is closed or another one opens", () => {
    const engine = race();
    onScreen(reading());
    onStatus({ state: "idle" });
    onStatus({ state: "idle", game: "zwift" });
    expect(engine.journal().game).toBe("mywhoosh");
    engine.stop();
  });

  it("keeps the game of a race resumed once it is closed, until another one runs", async () => {
    const before = race();
    onScreen(reading());
    const state = before.inProgress();
    before.stop();
    const after = new RaceEngine(model, 40_000, { kind: "sensors" }, () => undefined, undefined, undefined, undefined, "race", false, { state, gap: { unavailable: "no-game-file" } });
    after.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(after.journal().game).toBe("mywhoosh");
    onStatus({ state: "idle", game: "rouvy" });
    expect(after.journal().game).toBe("rouvy");
    after.stop();
  });

  it("goes on in Zwift from the distance to go, once the rider moves there", () => {
    const engine = race();
    onScreen(reading());
    onScreen(reading({ distanceM: 34_800 }));
    vi.advanceTimersByTime(100_000);
    const zwift = (over: Partial<GameProgress>) => onGame({ progress: { distanceM: 1200, speedKmh: 36, trendSpeedKmh: 36, lastSampleMs: Date.now(), rideStartMs: 1, ...over } });
    // Zwift left open in the background: nobody rides there.
    zwift({ speedKmh: 0 });
    zwift({ estimated: true });
    expect(engine.sourceLabel()).toContain("MyWhoosh");
    zwift({});
    expect(engine.progress()?.remainingM).toBeCloseTo(30_000);
    expect(engine.sourceLabel()).toContain("Zwift");
    zwift({ distanceM: 2200 });
    expect(engine.progress()?.remainingM).toBeCloseTo(29_000);
    engine.stop();
  });

  /** Borduro closed and opened again, one minute later. */
  const reopen = (engine: RaceEngine) => {
    const state = JSON.parse(JSON.stringify(engine.inProgress())) as RaceInProgress;
    engine.stop();
    vi.advanceTimersByTime(60_000);
    const next = new RaceEngine(model, 40_000, { kind: "sensors" }, () => undefined, undefined, undefined, undefined, "race", false, { state, gap: { unavailable: "no-game-file" } });
    next.start();
    return next;
  };

  it("takes up the race where it was after a restart, whatever file an old Zwift ride left", () => {
    let engine = race();
    onScreen(reading());
    onScreen(reading({ distanceM: 34_800 }));
    expect(engine.progress()?.remainingM).toBeCloseTo(30_000);
    engine = reopen(engine);
    // The recovery copy of a ride of last week, read at each launch: it is written while the rider moves.
    const lastWeek = Date.now() - 7 * 86_400_000;
    onGame({ progress: { distanceM: 21_000, speedKmh: 31, trendSpeedKmh: 31, lastSampleMs: lastWeek, rideStartMs: lastWeek - 2_400_000 } });
    onScreen(reading({ distanceM: 35_400 }));
    expect(engine.progress()?.remainingM).toBeCloseTo(29_400);
    engine.stop();
  });

  it("leaves the distance where the ride ended once Zwift saved it", () => {
    const engine = race();
    const zwift = (over: Partial<GameProgress>) => onGame({ progress: { distanceM: 200, speedKmh: 36, trendSpeedKmh: 36, lastSampleMs: Date.now(), rideStartMs: Date.now(), ...over } });
    const rideStartMs = Date.now();
    zwift({ rideStartMs });
    zwift({ rideStartMs, distanceM: 10_200, saved: true });
    vi.advanceTimersByTime(300_000);
    expect(engine.doneM()).toBeCloseTo(10_200);
    expect(engine.progress()?.remainingM).toBeCloseTo(29_800);
    engine.stop();
  });

  it("stays with the game on screen while its distance cannot be read, with Zwift left open", () => {
    const engine = race();
    onScreen(reading({ distanceM: undefined, powerW: 210 }));
    vi.advanceTimersByTime(1000);
    onGame({ progress: { distanceM: 3000, speedKmh: 0, trendSpeedKmh: 0, lastSampleMs: Date.now(), rideStartMs: 1 } });
    expect(engine.sourceLabel()).toBe("MyWhoosh live · screen");
    expect(engine.onScreen(Date.now())?.powerW).toBe(210);
    // The distance of a ride nobody rides is not that of the race.
    expect(engine.progress()).toBeUndefined();
    engine.stop();
  });

  it("uses the screen's power and heart rate without sensors, and names the game", () => {
    const engine = race();
    onScreen(reading({ powerW: 210, hr: 150, cadence: 90 }));
    const now = engine.readings.snapshot(Date.now());
    expect([now.power.value, now.hr.value, now.cadence.value]).toEqual([210, 150, 90]);
    expect(engine.sourceLabel()).toBe("MyWhoosh live · screen");
    expect(engine.journal().game).toBe("mywhoosh");
    engine.stop();
  });

  it("leaves out Sauce, which only knows Zwift, while the race is read on another game's screen", () => {
    const engine = race();
    const sauce = () => onRivals({ updatedAtMs: Date.now(), source: "sauce", nearby: [], self: { powerW: 0, hr: 70, remainingM: 5000, speedKmh: 0 } });
    for (let s = 0; s <= 60; s++) {
      onScreen(reading({ distanceM: 24_800 + 10 * s, powerW: 350, hr: 160 }));
      vi.advanceTimersByTime(500);
      sauce();
      vi.advanceTimersByTime(500);
    }
    expect(engine.progress()?.remainingM).toBeCloseTo(39_400);
    // A minute at 100 W above critical power.
    expect(engine.session.balanceJ).toBeCloseTo(model.wPrime - 6000, -1);
    expect(engine.readings.get("hr", Date.now()).value).toBe(160);
    engine.stop();
  });

  it("does not take the 0 of a game without a heart rate strap for a heart rate", () => {
    const engine = race();
    onScreen(reading({ powerW: 0, hr: 0, cadence: 0 }));
    expect(engine.readings.snapshot(Date.now()).hr.value).not.toBe(0);
    engine.stop();
  });
});

it("reads no screen until the rider turns it on", () => {
  expect(normalizeSettings({})).toMatchObject({ readGameScreen: false, screenTrial: false });
  expect(normalizeSettings({ readGameScreen: "yes" })).toMatchObject({ readGameScreen: false });
});
