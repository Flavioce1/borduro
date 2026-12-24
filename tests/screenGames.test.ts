import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePrograms, windowsProgram } from "../app/main/gameProcess";
import { ScreenReader, type ScreenReaderDeps, type ScreenWorkerReply } from "../app/main/screenReader";
import { ScreenTrial } from "../app/main/screenTrial";
import { RaceEngine } from "../app/renderer/src/race/engine";
import type { ScreenCaptureRequest, ScreenStatus } from "../app/shared/screen";
import { normalizeSettings } from "../app/shared/settings";
import type { CriticalPowerModel } from "../src/engine/criticalPower";
import { gameWindow, runningGame } from "../src/game/running";
import type { GameProgress } from "../src/race/gameProgress";
import { HUD_REGION } from "../src/screen/display";
import type { Token } from "../src/screen/ocr";
import type { ScreenReading } from "../src/screen/tracker";

describe("which game is running", () => {
  it("knows each app from its program, on macOS and Windows", () => {
    expect(runningGame(["/sbin/launchd", "/Applications/Zwift.app/Contents/MacOS/ZwiftAppSilicon"])).toBe("zwift");
    expect(runningGame(["/Applications/ROUVY.app/Contents/MacOS/ROUVY"])).toBe("rouvy");
    expect(runningGame(["MyWhoosh.exe"])).toBe("mywhoosh");
    expect(runningGame(["C:\\Games\\MyWhoosh-Win64-Shipping.exe"])).toBe("mywhoosh");
  });

  it("ignores launchers and helpers left open", () => {
    expect(runningGame(["ZwiftLauncher.exe", "ROUVY Helper (Renderer)", "/usr/bin/less"])).toBeUndefined();
  });

  it("keeps the game followed while another one is open", () => {
    expect(runningGame(["ZwiftApp.exe", "MyWhoosh.exe"], "mywhoosh")).toBe("mywhoosh");
    expect(runningGame(["ZwiftApp.exe"], "mywhoosh")).toBe("zwift");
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
    expect(gameWindow(windows, "mywhoosh")?.name).toBe("MyWhoosh");
    expect(gameWindow(windows, "rouvy")).toBeUndefined();
  });
});

const FIELDS = [undefined, "hr", "powerW", "cadence", undefined, undefined, "distanceKm", undefined] as const;
/** The five numbers of MyWhoosh, placed in the part of the window that is captured. */
const hud = (km: string): Token[] => {
  const r = HUD_REGION.mywhoosh;
  return ([["01:05", 419, 42, 55, 45], ["106", 352, 101, 33, 43], ["155", 424, 101, 40, 45], ["88", 525, 97, 21, 51], ["34", 369, 174, 14, 32], ["km/h", 383, 174, 29, 32], [km, 492, 175, 31, 31], ["km", 528, 175, 14, 31]] as const)
    .map(([text, x, y, w, h], i) => ({ text, score: 0.99, ...(FIELDS[i] && { field: FIELDS[i] }), x: (x / 1000 - r.x) / r.w, y: (y / 1000 - r.y) / r.h, w: w / 1000 / r.w, h: h / 1000 / r.h }));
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

  it("gives up after the reader crashed three times", async () => {
    const s = setup();
    for (let i = 0; i < 3; i++) {
      await s.reader.tick();
      s.workers.at(-1)!.exit();
    }
    await s.reader.tick();
    expect(s.reader.status().state).toBe("unavailable");
    expect(s.workers).toHaveLength(3);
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
});

describe("a race followed on the game's screen", () => {
  const model: CriticalPowerModel = { cp: 250, wPrime: 20_000 };
  let onScreen: (r: ScreenReading) => void;
  let onGame: (m: { progress: GameProgress }) => void;
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    vi.stubGlobal("window", {
      coach: {
        autosaveRace: async () => undefined,
        onCoachDelta: () => () => undefined,
        onGameProgress: (cb: typeof onGame) => ((onGame = cb), () => undefined),
        onScreenReading: (cb: typeof onScreen) => ((onScreen = cb), () => undefined),
        onScreenStatus: () => () => undefined,
        screenStatus: async () => ({ state: "idle" }),
        onRivals: () => () => undefined,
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

  it("uses the screen's power and heart rate without sensors, and names the game", () => {
    const engine = race();
    onScreen(reading({ powerW: 210, hr: 150, cadence: 90 }));
    const now = engine.readings.snapshot(Date.now());
    expect([now.power.value, now.hr.value, now.cadence.value]).toEqual([210, 150, 90]);
    expect(engine.sourceLabel()).toBe("MyWhoosh live · screen");
    expect(engine.journal().game).toBe("mywhoosh");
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
