import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePrograms, windowsProgram } from "../app/main/gameProcess";
import { GameWatcher } from "../app/main/gameWatcher";
import type { GameStatus } from "../app/shared/api";
import { runningGame } from "../src/game/running";

describe("whether Zwift is running", () => {
  it("is known from its program, on macOS and Windows", () => {
    expect(runningGame(["/sbin/launchd", "/Applications/Zwift.app/Contents/MacOS/ZwiftAppSilicon"])).toBe("zwift");
    expect(runningGame(["explorer.exe", "ZwiftApp.exe"])).toBe("zwift");
    expect(runningGame(["C:\\Program Files (x86)\\Zwift\\ZwiftApp.exe"])).toBe("zwift");
  });

  it("is not told by launchers and helpers left open, nor by another program", () => {
    expect(runningGame(["ZwiftLauncher.exe", "ZwiftAppCrashHandler.exe", "/usr/bin/less"])).toBeUndefined();
    expect(runningGame([])).toBeUndefined();
  });
});

describe("the list of programs", () => {
  it("is read from the output of each system", () => {
    expect(parsePrograms('"ZwiftApp.exe","1234","Console","1","900 K"\r\n"explorer.exe","88","Console","1","90 K"\r\n', "win32")).toEqual(["ZwiftApp.exe", "explorer.exe"]);
    expect(parsePrograms("/sbin/launchd\n  /usr/bin/less\n\n", "darwin")).toEqual(["/sbin/launchd", "/usr/bin/less"]);
  });

  it("comes from the Windows folder, never from the folder the app was started in", () => {
    expect(windowsProgram("tasklist.exe")).toMatch(/^[A-Z]:\\.*\\System32\\tasklist\.exe$/i);
  });
});

describe("the game watcher", () => {
  let programs: string[] | undefined;
  let told: GameStatus[];
  let watcher: GameWatcher;
  const look = () => vi.advanceTimersByTimeAsync(4000);

  beforeEach(() => {
    vi.useFakeTimers();
    programs = undefined;
    told = [];
    watcher = new GameWatcher({ programs: async () => programs, onStatus: (status) => told.push(status) });
    watcher.start();
  });
  afterEach(() => {
    watcher.stop();
    vi.useRealTimers();
  });

  it("does not know whether Zwift runs until the programs could be listed", async () => {
    await look();
    expect(watcher.zwiftRuns).toBeUndefined();
    expect(told).toEqual([]);
    programs = ["explorer.exe"];
    await look();
    expect(watcher.zwiftRuns).toBe(false);
    expect(told).toEqual([{}]);
  });

  it("tells once when Zwift opens and when it closes, and keeps it while the list fails", async () => {
    programs = ["ZwiftApp.exe"];
    await look();
    await look();
    expect(watcher.status()).toEqual({ game: "zwift" });
    programs = undefined;
    await look();
    expect(watcher.zwiftRuns).toBe(true);
    programs = ["explorer.exe"];
    await look();
    expect(watcher.zwiftRuns).toBe(false);
    expect(told).toEqual([{ game: "zwift" }, {}]);
  });

  it("looks no more once stopped", async () => {
    await look();
    watcher.stop();
    programs = ["ZwiftApp.exe"];
    await look();
    expect(told).toEqual([]);
  });
});
