import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RaceEngine } from "../app/renderer/src/race/engine";
import * as sensors from "../app/renderer/src/race/liveSensors";
import type { CourseMessage, GameProgressMessage, ResumeMessage } from "../app/shared/api";
import type { FinishEstimate } from "../src/race/routeFinish";
import type { RivalsSnapshot } from "../src/rivals/types";
import { type ScreenReading } from "../src/screen/tracker";

const model = { cp: 250, wPrime: 20_000 };
const T0 = Date.UTC(2026, 11, 21, 18);

let send: {
  ble: Parameters<typeof sensors.onValue>[0];
  game: (m: GameProgressMessage) => void;
  screen: (r: ScreenReading) => void;
  rivals: (s: RivalsSnapshot) => void;
  course: (c: CourseMessage) => void;
};

beforeEach(() => {
  send = {} as typeof send;
  const none = () => () => undefined;
  vi.stubGlobal("window", {
    coach: {
      onCoachDelta: none,
      onScreenStatus: none,
      onGameProgress: (cb: typeof send.game) => ((send.game = cb), () => undefined),
      onScreenReading: (cb: typeof send.screen) => ((send.screen = cb), () => undefined),
      onRivals: (cb: typeof send.rivals) => ((send.rivals = cb), () => undefined),
      onCourse: (cb: typeof send.course) => ((send.course = cb), () => undefined),
      screenStatus: async () => ({ state: "idle" }),
      getLiveGame: async () => ({}),
      autosaveRace: async () => undefined,
      phrase: async () => ({ error: "offline", ms: 1 }),
    },
  });
  vi.spyOn(sensors, "onValue").mockImplementation((cb) => ((send.ble = cb), () => undefined));
});

afterEach(() => {
  for (const key of ["power", "hr", "cadence"] as const) sensors.liveReadings.clear(key);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("found by these races", () => {
  const start = (resume?: ResumeMessage, nowMs = T0) => {
    vi.useFakeTimers({ now: nowMs });
    const engine = new RaceEngine(model, 40_000, { kind: "sensors" }, () => undefined, undefined, undefined, undefined, "race", false, resume);
    engine.start();
    return engine;
  };
  const pedal = (engine: RaceEngine, seconds: number) => {
    for (let s = 0; s < seconds; s++) {
      vi.advanceTimersByTime(1000);
      send.ble("power", 300, performance.now() / 1000);
    }
    return engine;
  };
  const onScreen = (distanceM: number) => send.screen({ game: "mywhoosh", atMs: Date.now(), distanceM, distanceDecimals: 1, speedKmh: 36 });

  it("keeps the race clock and the curves in place when the computer's clock is set back", () => {
    const engine = pedal(start(), 60);
    vi.setSystemTime(Date.now() - 3_600_000);
    pedal(engine, 60);
    expect(engine.elapsedS()).toBeCloseTo(120);
    expect(engine.journal().trace?.startS).toBe(1);
    engine.stop();
  });

  it("counts the power at once in a race resumed after the clock was set back", () => {
    const before = pedal(start(), 120);
    const state = before.inProgress();
    before.stop();
    const after = start({ state, gap: { unavailable: "no-game-file" } }, T0 - 3_600_000);
    pedal(after, 10);
    expect(after.session.balanceJ).toBeCloseTo(before.session.balanceJ - 10 * 50);
    expect(after.elapsedS()).toBeCloseTo(130);
    after.stop();
  });

  it("moves the distance to go on while Sauce is silent, without a jump once it is given up", () => {
    const engine = start();
    send.rivals({ source: "sauce", nearby: [], updatedAtMs: Date.now(), self: { speedKmh: 36, remainingM: 3000 } });
    vi.advanceTimersByTime(10_000);
    expect(engine.progress()?.remainingM).toBeCloseTo(2900);
    engine.stop();
  });

  it("shows the distance to go just typed, between two readings of the screen", () => {
    const engine = start();
    onScreen(24_800);
    vi.advanceTimersByTime(4000);
    engine.calibrateRemainingKm(5);
    expect(engine.progress()?.remainingM).toBeCloseTo(5000);
    engine.stop();
  });

  it("counts from zero when the game on screen is closed and opened again", () => {
    const engine = start();
    onScreen(24_800);
    onScreen(30_000);
    expect(engine.progress()?.remainingM).toBeCloseTo(34_800);
    vi.advanceTimersByTime(60_000);
    onScreen(100);
    // 64.7 km to go in a race of 40 km otherwise.
    expect(engine.progress()?.remainingM).toBeCloseTo(39_900);
    engine.stop();
  });

  it("forgets the finish of the Zwift route once the rider is in another game", () => {
    const engine = start();
    const finish: FinishEstimate = { finishM: 39_400, nominalM: 40_000, basis: "learned", completions: 0 };
    send.course({ rideStartMs: T0, route: { name: "Loop", routeM: 39_500, leadinM: 500 }, finish });
    for (let s = 1; s <= 60; s++) {
      vi.advanceTimersByTime(1000);
      send.game({ progress: { distanceM: 10 * s, speedKmh: 36, trendSpeedKmh: 36, lastSampleMs: Date.now(), rideStartMs: T0 }, fileMtimeMs: Date.now(), writeIntervalS: 40 });
      engine.progress();
    }
    expect(engine.progress()?.remainingM).toBeCloseTo(38_800);
    onScreen(0);
    expect(engine.progress()?.remainingM).toBeCloseTo(40_000);
    engine.stop();
  });
});
