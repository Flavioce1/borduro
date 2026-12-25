import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RaceEngine } from "../app/renderer/src/race/engine";
import type { ScreenStatus } from "../app/shared/screen";
import type { CriticalPowerModel } from "../src/engine/criticalPower";
import { WBalanceTracker } from "../src/engine/wBalance";
import type { ScreenReading } from "../src/screen/tracker";

/** A race whose numbers are read in the game's window, about once a second, against the truth. */
describe("the numbers of a race read on screen", () => {
  const model: CriticalPowerModel = { cp: 250, wPrime: 20_000 };
  let onScreen: (r: ScreenReading) => void;
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    vi.stubGlobal("window", {
      coach: {
        autosaveRace: async () => undefined,
        logSensorEvent: () => undefined,
        onCoachDelta: () => () => undefined,
        onGameProgress: () => () => undefined,
        onScreenReading: (cb: typeof onScreen) => ((onScreen = cb), () => undefined),
        onScreenStatus: () => () => undefined,
        screenStatus: async (): Promise<ScreenStatus> => ({ state: "idle" }),
        onRivals: () => () => undefined,
        onCourse: () => () => undefined,
        getLiveGame: async () => ({}),
      },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const race = (raceDistanceM = 40_000) => {
    const engine = new RaceEngine(model, raceDistanceM, { kind: "sensors" }, () => undefined);
    engine.start();
    return engine;
  };
  const reading = (over: Partial<ScreenReading> = {}): ScreenReading => ({
    game: "mywhoosh", atMs: Date.now(), distanceM: 5000, distanceDecimals: 2, speedKmh: 36, powerW: 210, hr: 150, cadence: 90, ...over,
  });

  it("keeps counting the reserve when one picture in two or three cannot be read", () => {
    const engine = race();
    const truth = new WBalanceTracker(model);
    // Ten minutes, 30 s at 400 W then 30 s at 150 W; the seconds between two readings, as seen next to a real window.
    const powerAt = (s: number) => (s % 60 < 30 ? 400 : 150);
    const holes = [1, 3, 6, 1, 4, 5, 2, 1, 6, 3];
    let next = 0;
    for (let s = 0, i = 0; s <= 600; s++) {
      if (s === next) {
        onScreen(reading({ powerW: powerAt(s), distanceM: 5000 + 10 * s }));
        next += holes[i++ % holes.length]!;
      }
      truth.update(powerAt(s), 1);
      vi.advanceTimersByTime(1000);
    }
    expect(Math.abs(engine.session.balancePercent - truth.percent)).toBeLessThan(10);
    expect(engine.session.average(30)).toBeDefined();
    expect(engine.journal().summary.gapS).toBe(0);
    expect(engine.journal().summary.avgPower).toBeCloseTo(275, -1);
    engine.stop();
  });

  it("does not take the seconds between two readings for a lost sensor", () => {
    const engine = race();
    const status = () => {
      const { power, hr, cadence } = engine.readings.snapshot(Date.now());
      return [power.status, hr.status, cadence.status];
    };
    onScreen(reading());
    // A slow computer: one picture in three seconds, and as long to read it.
    vi.advanceTimersByTime(4900);
    expect(status()).toEqual(["ok", "ok", "ok"]);
    // The window shows them no longer than that either: everything read on screen stops being current at once.
    vi.advanceTimersByTime(200);
    expect(status()).toEqual(["stale", "stale", "stale"]);
    expect(engine.onScreen(Date.now())).toBeUndefined();
    engine.stop();
  });
});
