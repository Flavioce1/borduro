import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isRaceInProgress } from "../app/main/raceInProgress";
import { RaceEngine } from "../app/renderer/src/race/engine";
import type { CourseMessage, RaceInProgress, RideMode } from "../app/shared/api";
import type { ScreenStatus } from "../app/shared/screen";
import type { GameApp } from "../src/game/running";
import type { GameProgress } from "../src/race/gameProgress";
import type { RivalsSnapshot } from "../src/rivals/types";
import type { ScreenGame } from "../src/screen/display";
import type { ScreenReading } from "../src/screen/tracker";

/** The race window, told by hand what the games show and write. */
let onScreen: (r: ScreenReading) => void;
let onStatus: (s: ScreenStatus) => void;
let onGame: (m: { progress: GameProgress }) => void;
let onCourse: (c: CourseMessage) => void;
let onRivals: (snap: RivalsSnapshot) => void;
let engine: RaceEngine;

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
      onCourse: (cb: typeof onCourse) => ((onCourse = cb), () => undefined),
      getLiveGame: async () => ({}),
    },
  });
});
afterEach(() => {
  engine.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const model = { cp: 250, wPrime: 20_000 };
const wait = (seconds: number) => vi.advanceTimersByTime(seconds * 1000);
function start(raceDistanceM: number, { mode = "race" as RideMode, join = false } = {}): void {
  engine = new RaceEngine(model, raceDistanceM, { kind: "sensors", ...(join && { fromRideStart: true }) }, () => undefined, undefined, undefined, undefined, mode);
  engine.start();
}
/** Borduro stops dead, and the race goes on `seconds` later from what was saved. */
function reopen(seconds: number, change: (state: RaceInProgress) => void = () => undefined): void {
  const state = JSON.parse(JSON.stringify(engine.inProgress())) as RaceInProgress;
  engine.stop();
  change(state);
  expect(isRaceInProgress(state)).toBe(true);
  wait(seconds);
  const { source, raceDistanceM, mode } = state.resume;
  engine = new RaceEngine(model, raceDistanceM, source.kind === "sensors" ? source : { kind: "sensors" }, () => undefined, undefined, undefined, undefined, mode, false, { state, gap: { unavailable: "no-game-file" } });
  engine.start();
}
const shows = (game: ScreenGame, distanceM: number, over: Partial<ScreenReading> = {}) =>
  onScreen({ game, atMs: Date.now(), distanceM, distanceDecimals: 2, speedKmh: 36, ...over });
const zwift = (distanceM: number, over: Partial<GameProgress> = {}) =>
  onGame({ progress: { distanceM, speedKmh: 36, trendSpeedKmh: 36, lastSampleMs: Date.now(), rideStartMs: 1_800_000_000_000, ...over } });
/** The game that runs, the one followed when there are several; undefined once all are closed. */
const runs = (game?: GameApp) => onStatus({ state: "idle", ...(game && { game }) });
const kmToGo = () => (engine.progress()?.remainingM ?? Number.NaN) / 1000;
const other = (game: ScreenGame): ScreenGame => (game === "rouvy" ? "mywhoosh" : "rouvy");
const games = ["rouvy", "mywhoosh"] as const;

describe("a race that goes on in another game", () => {
  it.each(games)("keeps the distance to go when the ride of the other game is already under way, from %s", (game) => {
    start(3000);
    shows(game, 0);
    shows(game, 310);
    wait(40);
    // 0.6 km to go otherwise: the start of the first ride, 0, taken off the distance of the second.
    shows(other(game), 2400);
    expect(kmToGo()).toBeCloseTo(2.69);
    shows(other(game), 2900);
    expect(kmToGo()).toBeCloseTo(2.19);
  });

  it("keeps it there and back", () => {
    start(40_000);
    shows("mywhoosh", 0);
    shows("mywhoosh", 6000);
    shows("rouvy", 12_000);
    shows("rouvy", 13_000);
    expect(kmToGo()).toBeCloseTo(33);
    shows("mywhoosh", 6000);
    expect(kmToGo()).toBeCloseTo(33);
    shows("mywhoosh", 6500);
    expect(kmToGo()).toBeCloseTo(32.5);
  });

  it.each(games)("keeps it over a restart of Borduro, from %s, whatever version saved the race", (game) => {
    for (const saved of [() => undefined, (state: RaceInProgress) => delete state.resume.lastOnScreen?.game]) {
      start(3000);
      shows(game, 0);
      shows(game, 400);
      reopen(30, saved);
      shows(other(game), 1220);
      expect(kmToGo()).toBeCloseTo(2.6);
      shows(other(game), 1320);
      expect(kmToGo()).toBeCloseTo(2.5);
      engine.stop();
    }
  });

  it("takes a race saved without the name of its game for one that goes on in the same", () => {
    const unnamed = (state: RaceInProgress) => {
      delete state.resume.lastOnScreen?.game;
      delete state.journal.game;
    };
    start(40_000);
    shows("rouvy", 3000);
    shows("rouvy", 5000);
    reopen(30, unnamed);
    shows("rouvy", 5300);
    expect(kmToGo()).toBeCloseTo(37.7);
    reopen(30, unnamed);
    shows("rouvy", 100);
    expect(kmToGo()).toBeCloseTo(39.9);
  });

  it("keeps the distance to go typed by the rider", () => {
    start(40_000);
    shows("rouvy", 6000);
    engine.calibrateRemainingKm(5);
    shows("rouvy", 6500);
    shows("mywhoosh", 12_000);
    expect(kmToGo()).toBeCloseTo(4.5);
  });

  it.each(games)("goes on from Zwift in %s", (game) => {
    start(40_000);
    zwift(0);
    zwift(12_000);
    wait(60);
    // Back to 40 km otherwise.
    shows(game, 7000);
    expect(kmToGo()).toBeCloseTo(28);
    shows(game, 8000);
    expect(kmToGo()).toBeCloseTo(27);
  });

  it.each(games)("goes on from Zwift in %s, Borduro opened again in between", (game) => {
    start(40_000);
    zwift(0);
    zwift(12_000);
    reopen(30);
    // 33 km to go otherwise: the start of the ride in Zwift, 0, taken off the distance of the other game.
    shows(game, 7000);
    expect(kmToGo()).toBeCloseTo(28);
    shows(game, 8000);
    expect(kmToGo()).toBeCloseTo(27);
  });

  it("does not start again once the finish is crossed in Zwift, for the cool-down in another game", () => {
    start(3000);
    zwift(0);
    const finish = { finishM: 3000, nominalM: 3000, basis: "complete" as const, completions: 1 };
    onCourse({ rideStartMs: 1_800_000_000_000, route: { name: "Loop", routeM: 2700, leadinM: 300 }, finish });
    zwift(3000);
    expect(engine.progress()).toMatchObject({ remainingM: 0, finished: true });
    for (const distanceM of [0, 200, 4000]) {
      shows("mywhoosh", distanceM);
      expect(engine.progress()).toMatchObject({ remainingM: 0, finished: true });
    }
  });

  /** The first file of a Zwift ride comes 40 s after its start. */
  const zwiftBegins = (metresPerSecond = 10) => {
    const rideStartMs = Date.now();
    wait(40);
    zwift(40 * metresPerSecond, { rideStartMs });
    return rideStartMs;
  };

  it.each(games)("goes on from %s in Zwift, its first seconds included", (game) => {
    start(40_000);
    runs(game);
    shows(game, 0);
    shows(game, 6000);
    runs();
    wait(20);
    runs("zwift");
    wait(20);
    const rideStartMs = zwiftBegins();
    // 34 km to go otherwise, once 90 s had gone by: 400 m missing until the finish.
    expect(kmToGo()).toBeCloseTo(33.6);
    expect(engine.liveSpeedKmh()).toBe(36);
    zwift(1400, { rideStartMs });
    expect(kmToGo()).toBeCloseTo(32.6);
  });

  it("goes on in Zwift as soon as the rider moves there, a ride left standing still on screen", () => {
    start(40_000);
    runs("rouvy");
    shows("rouvy", 6000);
    shows("rouvy", 7000);
    const rideStartMs = Date.now();
    for (let s = 0; s < 40; s++) {
      wait(1);
      shows("rouvy", 7000, { speedKmh: 0 });
    }
    runs("zwift");
    zwift(400, { rideStartMs });
    expect(kmToGo()).toBeCloseTo(38.6);
  });

  it("goes on in Zwift, Borduro opened again in between", () => {
    start(40_000);
    runs("mywhoosh");
    shows("mywhoosh", 0);
    shows("mywhoosh", 6000);
    reopen(20);
    runs("zwift");
    zwiftBegins();
    expect(kmToGo()).toBeCloseTo(33.6);
  });

  // Closed in the middle of a ride, Zwift cut it short: the race goes on. A ride the rider ended was not the race.
  it.each([[true, 27.6], [false, 39.6]])("counts the first seconds of the next ride once Zwift was closed (ride cut short: %s)", (cut, km) => {
    start(40_000);
    runs("zwift");
    zwift(0);
    zwift(12_000);
    zwift(12_000, { saved: true, ...(cut && { cut }) });
    runs();
    wait(90);
    runs("zwift");
    zwiftBegins();
    expect(kmToGo()).toBeCloseTo(km);
  });

  it("follows the distance typed during the first seconds of the ride in Zwift", () => {
    start(40_000);
    runs("rouvy");
    shows("rouvy", 0);
    shows("rouvy", 6000);
    runs("zwift");
    wait(100);
    const rideStartMs = Date.now();
    wait(30);
    engine.calibrateRemainingKm(30);
    wait(10);
    zwift(400, { rideStartMs });
    expect(kmToGo()).toBeCloseTo(30);
  });

  it("keeps the clock of a race joined on screen when it goes on in Zwift", () => {
    start(40_000, { join: true });
    runs("mywhoosh");
    shows("mywhoosh", 6000);
    wait(300);
    runs("zwift");
    zwiftBegins();
    expect(engine.elapsedS()).toBeCloseTo(340);
  });

  it("adds up the road of a ride without a finish, on to Zwift and to its next ride", () => {
    start(0, { mode: "ride" });
    runs("rouvy");
    shows("rouvy", 0);
    shows("rouvy", 6000);
    runs("zwift");
    const rideStartMs = zwiftBegins();
    zwift(1400, { rideStartMs, saved: true });
    wait(60);
    zwiftBegins();
    expect(engine.doneM()).toBeCloseTo(7800);
    engine.stop();
    expect(engine.journal().road?.distanceM).toBeCloseTo(7800);
  });

  it("adds up the road of a ride without a finish", () => {
    start(0, { mode: "ride" });
    shows("rouvy", 0);
    shows("rouvy", 400);
    shows("mywhoosh", 1220);
    shows("mywhoosh", 1320);
    engine.stop();
    expect(engine.journal().road?.distanceM).toBeCloseTo(500);
  });

  it.each(games)("counts the race from the start of a ride that begins in the other game, from %s", (game) => {
    start(3000);
    shows(game, 0);
    shows(game, 400);
    shows(other(game), 0);
    expect(kmToGo()).toBeCloseTo(3);
    shows(other(game), 200);
    expect(kmToGo()).toBeCloseTo(2.8);
  });
});

describe("a race in a game whose numbers are not read, or not yet", () => {
  it.each(games)("does not count it on the ride left open in Zwift, in %s", (game) => {
    const rideStartMs = Date.now() - 1_200_000;
    start(40_000);
    runs(game);
    // 40 km to go and 0 km/h otherwise, for the whole race when the reading is off.
    for (const over of [{ speedKmh: 0, trendSpeedKmh: 0 }, { estimated: true }, {}]) {
      zwift(12_000, { rideStartMs, ...over });
      expect(engine.progress()).toBeUndefined();
      expect(engine.liveSpeedKmh()).toBeUndefined();
    }
    shows(game, 700);
    expect(kmToGo()).toBeCloseTo(40);
  });

  it("drops the ride of Zwift taken before the list of programs was read", () => {
    start(40_000);
    zwift(12_000, { speedKmh: 0, trendSpeedKmh: 0 });
    runs("mywhoosh");
    wait(61);
    expect(engine.progress()).toBeUndefined();
    shows("mywhoosh", 300);
    expect(kmToGo()).toBeCloseTo(39.7);
  });

  it("does not take the figures of Sauce, which only knows Zwift", () => {
    const sauce = () => onRivals({ updatedAtMs: Date.now(), source: "sauce", nearby: [], self: { powerW: 0, remainingM: 5000, speedKmh: 0 } });
    start(40_000);
    sauce();
    expect(kmToGo()).toBeCloseTo(5);
    runs("rouvy");
    expect(engine.progress()).toBeUndefined();
    expect(engine.hasFreshRivals).toBe(false);
    sauce();
    expect(engine.progress()).toBeUndefined();
    runs("zwift");
    sauce();
    expect(kmToGo()).toBeCloseTo(5);
  });
});

describe("a game closed during the race", () => {
  it.each(games)("leaves the distance where it was, from %s", (game) => {
    start(40_000);
    runs(game);
    shows(game, 0);
    shows(game, 6000);
    runs();
    for (const seconds of [10, 50, 600]) {
      wait(seconds);
      expect(kmToGo()).toBeCloseTo(34);
      expect(engine.liveSpeedKmh() ?? 0).toBe(0);
    }
    runs(game);
    shows(game, 6000);
    expect(kmToGo()).toBeCloseTo(34);
    shows(game, 6500);
    expect(kmToGo()).toBeCloseTo(33.5);
  });

  it("leaves it where Zwift was closed, though its distance is carried on at the last speed", () => {
    start(40_000);
    runs("zwift");
    zwift(0);
    zwift(12_000);
    runs();
    for (let s = 1; s <= 600; s++) {
      wait(1);
      zwift(12_000 + 10 * s, s > 20 ? { estimated: true } : {});
      expect(kmToGo()).toBeCloseTo(28);
    }
    expect(engine.liveSpeedKmh() ?? 0).toBe(0);
    // Its last file, once the ride is saved.
    zwift(12_050, { saved: true });
    expect(kmToGo()).toBeCloseTo(27.95);
  });

  it.each(["rouvy", "zwift"] as const)("no longer knows it once the rider had the time to start in another game, not read, from %s", (game) => {
    const from = { rouvy: (distanceM: number) => shows("rouvy", distanceM), zwift }[game];
    start(40_000);
    runs(game);
    from(0);
    from(12_000);
    runs("mywhoosh");
    wait(60);
    expect(kmToGo()).toBeCloseTo(28);
    wait(60);
    expect(engine.progress()).toBeUndefined();
    expect(engine.doneM()).toBeUndefined();
    engine.calibrateRemainingKm(25);
    wait(300);
    expect(kmToGo()).toBeCloseTo(25);
    engine.stop();
  });

  it("follows Zwift again when the rider had only opened another game", () => {
    start(40_000);
    runs("zwift");
    zwift(0);
    zwift(12_000, { speedKmh: 0 });
    runs("mywhoosh");
    wait(120);
    runs("zwift");
    zwift(12_100);
    expect(kmToGo()).toBeCloseTo(27.9);
  });
});

describe("a race that starts again from zero in the same game", () => {
  const hidden: [number, number][] = [[60, 600], [120, 1200], [280, 2800]];

  it.each(games)("counts from there after a warm-up, though its first distance is read late, in %s", (game) => {
    for (const [seconds, distanceM] of hidden) {
      start(40_000);
      shows(game, 4000);
      wait(100);
      shows(game, 5000);
      wait(seconds);
      // 41 to 43 km to go otherwise, until the finish: the distance of the race taken off the start of the warm-up.
      shows(game, distanceM);
      expect(kmToGo()).toBeCloseTo((40_000 - distanceM) / 1000);
      wait(10);
      shows(game, distanceM + 100);
      expect(kmToGo()).toBeCloseTo((39_900 - distanceM) / 1000);
      engine.stop();
    }
  });

  it.each(games)("counts from there once Borduro is opened again, in %s", (game) => {
    for (const [seconds, distanceM] of hidden) {
      start(40_000);
      shows(game, 4000);
      wait(100);
      shows(game, 5000);
      reopen(seconds);
      shows(game, distanceM);
      expect(kmToGo()).toBeCloseTo((40_000 - distanceM) / 1000);
      engine.stop();
    }
  });

  it("goes on in the same ride when the rider rode on while the numbers were hidden", () => {
    start(40_000);
    shows("mywhoosh", 0);
    wait(600);
    shows("mywhoosh", 6000);
    wait(300);
    shows("mywhoosh", 9200);
    expect(kmToGo()).toBeCloseTo(30.8);
  });
});
