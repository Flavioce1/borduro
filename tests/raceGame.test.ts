import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RaceEngine } from "../app/renderer/src/race/engine";
import type { CoachApi, RaceInProgress } from "../app/shared/api";
import type { ScreenStatus } from "../app/shared/screen";
import type { CriticalPowerModel } from "../src/engine/criticalPower";
import type { GameProgress } from "../src/race/gameProgress";
import type { RivalsSnapshot } from "../src/rivals/types";

const START = 1_800_000_000_000;
const model: CriticalPowerModel = { cp: 250, wPrime: 20_000 };

/** What the main process already knows of Zwift when the race starts. */
let live: Awaited<ReturnType<CoachApi["getLiveGame"]>>;
let onStatus: (s: ScreenStatus) => void;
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
      onScreenReading: () => () => undefined,
      onScreenStatus: (cb: typeof onStatus) => ((onStatus = cb), () => undefined),
      screenStatus: async () => ({ state: "idle" }),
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

async function race(resume?: RaceInProgress) {
  engine = new RaceEngine(model, 20_000, { kind: "sensors" }, () => undefined, undefined, undefined, undefined, "race", false, resume && { state: resume, gap: { unavailable: "no-game-file" } });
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
    ["its program", () => onStatus({ state: "idle", game: "zwift" })],
    ["its ride file", () => file()],
    ["Sauce with the rider", () => sauce({ self: { speedKmh: 36 } })],
    ["Sauce with riders around", () => sauce({ nearby: [{ id: "1", name: "A. Rider", gapS: 2 }] })],
  ])("is Zwift as soon as %s tells it, even late in the race", async (_sign, tell) => {
    await race();
    vi.advanceTimersByTime(600_000);
    tell();
    expect(engine.sourceLabel()).toContain("Zwift");
    // Closed before the end, it is still the game of the race.
    onStatus({ state: "idle" });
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
