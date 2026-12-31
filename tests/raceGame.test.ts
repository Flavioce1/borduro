import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RaceEngine } from "../app/renderer/src/race/engine";
import type { CoachApi, GameStatus, RaceInProgress, RideMode } from "../app/shared/api";
import type { CriticalPowerModel } from "../src/engine/criticalPower";
import type { GameProgress } from "../src/race/gameProgress";
import type { RivalsSnapshot } from "../src/rivals/types";

const START = 1_800_000_000_000;
const model: CriticalPowerModel = { cp: 250, wPrime: 20_000 };

/** What the main process already knows of Zwift when the race starts. */
let live: Awaited<ReturnType<CoachApi["getLiveGame"]>>;
let onStatus: (s: GameStatus) => void;
let onRivals: (s: RivalsSnapshot) => void;
let onGame: (m: { progress: GameProgress }) => void;
let engine: RaceEngine;

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  live = {};
  vi.stubGlobal("window", {
    coach: {
      autosaveRace: async () => undefined,
      onCoachDelta: () => () => undefined,
      onGameProgress: (cb: typeof onGame) => ((onGame = cb), () => undefined),
      onGameStatus: (cb: typeof onStatus) => ((onStatus = cb), () => undefined),
      gameStatus: async () => ({}),
      onRivals: (cb: typeof onRivals) => ((onRivals = cb), () => undefined),
      onCourse: () => () => undefined,
      getLiveGame: async () => live,
    },
  });
});
afterEach(() => {
  engine.stop();
  vi.useRealTimers();
});

async function race(resume?: RaceInProgress, mode: RideMode = "race") {
  engine = new RaceEngine(model, mode === "ride" ? 0 : 20_000, { kind: "sensors" }, () => undefined, undefined, undefined, undefined, mode, false, resume && { state: resume, gap: { unavailable: "no-game-file" } });
  engine.start();
  await vi.advanceTimersByTimeAsync(0);
}
const file = (over: Partial<GameProgress> = {}) => onGame({ progress: { distanceM: 800, speedKmh: 36, trendSpeedKmh: 36, lastSampleMs: Date.now(), rideStartMs: START - 60_000, ...over } });
const sauce = (over: Partial<RivalsSnapshot>) => onRivals({ updatedAtMs: Date.now(), source: "sauce", nearby: [], ...over });
const zwiftLog = (logMtimeMs: number) => ({ route: { totalDistanceM: 20_000, routeDistanceM: 20_000, leadinM: 0, ascentM: 100, riding: true, atStart: true, logMtimeMs } });

describe("the game a race is ridden in", () => {
  it("is never named as long as none is seen", async () => {
    await race();
    expect(engine.sourceLabel()).toBe("Sensors only");
    expect(engine.journal()).toMatchObject({ source: "sensors", sensorsOnly: true });
    expect(engine.journal()).not.toHaveProperty("game");
  });

  it.each<[string, () => void]>([
    ["its program", () => onStatus({ game: "zwift" })],
    ["its ride file", () => file()],
    ["Sauce with the rider", () => sauce({ self: { speedKmh: 36 } })],
    ["Sauce with riders around", () => sauce({ nearby: [{ id: "1", name: "A. Rider", gapS: 2 }] })],
  ])("is Zwift as soon as %s tells it, even late in the race", async (_sign, tell) => {
    await race();
    vi.advanceTimersByTime(600_000);
    tell();
    expect(engine.sourceLabel()).toContain("Zwift");
    // Closed before the end, it is still the game of the race.
    onStatus({});
    expect(engine.sourceLabel()).toContain("Zwift");
    expect(engine.journal()).not.toHaveProperty("sensorsOnly");
  });

  it("is Zwift from the start when a ride is open in it, before the first ride file", async () => {
    live = zwiftLog(START - 5000);
    await race();
    expect(engine.sourceLabel()).toBe("Zwift live");
  });

  it("is not guessed from what Zwift left behind", async () => {
    live = zwiftLog(START - 3_600_000);
    await race();
    file({ lastSampleMs: START - 86_400_000, rideStartMs: START - 90_000_000 });
    sauce({});
    expect(engine.sourceLabel()).toBe("Sensors only");
  });

  it("follows the race through a restart, and older races still read as Zwift", async () => {
    await race();
    const state = JSON.parse(JSON.stringify(engine.inProgress())) as RaceInProgress;
    engine.stop();
    await race(state);
    expect(engine.sourceLabel()).toBe("Sensors only");
    engine.stop();
    const { sensorsOnly: _unknownThen, ...journal } = state.journal;
    await race({ ...state, journal });
    expect(engine.sourceLabel()).toBe("Zwift live");
    expect(engine.journal()).not.toHaveProperty("sensorsOnly");
  });
});

describe("Zwift closed, or its next ride", () => {
  const zwift = (distanceM: number, over: Partial<GameProgress> = {}) => file({ distanceM, rideStartMs: START, ...over });
  const kmToGo = () => (engine.progress()?.remainingM ?? Number.NaN) / 1000;
  /** Another ride begins at 10 m/s: its first file comes 40 s after its start. */
  const nextRide = () => {
    const rideStartMs = Date.now();
    vi.advanceTimersByTime(40_000);
    zwift(400, { rideStartMs });
  };

  // Closed in the middle of a ride, Zwift cut it short: the race goes on. A ride the rider ended was not the race.
  it.each([[true, 7.6], [false, 19.6]])("counts the first seconds of the next ride once Zwift was closed (ride cut short: %s)", async (cut, km) => {
    await race();
    onStatus({ game: "zwift" });
    zwift(0);
    zwift(12_000);
    zwift(12_000, { saved: true, ...(cut && { cut }) });
    onStatus({});
    vi.advanceTimersByTime(90_000);
    onStatus({ game: "zwift" });
    nextRide();
    expect(kmToGo()).toBeCloseTo(km);
  });

  it("leaves the distance where Zwift was closed, though it is carried on at the last speed", async () => {
    await race();
    onStatus({ game: "zwift" });
    zwift(0);
    zwift(12_000);
    onStatus({});
    for (let s = 1; s <= 600; s++) {
      vi.advanceTimersByTime(1000);
      zwift(12_000 + 10 * s, s > 20 ? { estimated: true } : {});
      expect(kmToGo()).toBeCloseTo(8);
    }
    expect(engine.liveSpeedKmh() ?? 0).toBe(0);
    // Its last file, once the ride is saved.
    zwift(12_050, { saved: true });
    expect(kmToGo()).toBeCloseTo(7.95);
  });

  it("adds up the road of a ride without a finish over two rides of Zwift", async () => {
    await race(undefined, "ride");
    onStatus({ game: "zwift" });
    zwift(0);
    zwift(1000);
    zwift(1000, { saved: true });
    vi.advanceTimersByTime(60_000);
    nextRide();
    expect(engine.doneM()).toBeCloseTo(1400);
    engine.stop();
    expect(engine.journal().road?.distanceM).toBeCloseTo(1400);
  });
});
