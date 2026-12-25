import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RaceEngine, tourSource } from "../app/renderer/src/race/engine";
import { isReplaySource } from "../app/shared/api";
import { setLanguage } from "../app/shared/i18n";
import { demoRace } from "../src/demo/demoRace";
import { fitCriticalPower } from "../src/engine/criticalPower";

const autosaveRace = vi.fn(async () => undefined);
const phrase = vi.fn(async () => ({ error: "Server unreachable", ms: 1 }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  // Nothing else of the app is reachable: the demo would fail if it listened to the sensors, a game or Sauce.
  vi.stubGlobal("window", { coach: { autosaveRace, phrase, onCoachDelta: () => () => undefined } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setLanguage("en");
});

function startDemo() {
  const tour = demoRace();
  const engine = new RaceEngine(tour.model, tour.distanceM, tourSource(tour), () => undefined, undefined, tour.weightKg, tour.rider, "race", true);
  engine.start();
  return { tour, engine };
}

describe("the made-up race", () => {
  it("is the same every time, lasts a few minutes and crosses its line", () => {
    const { samples, distanceM } = demoRace();
    expect(demoRace().samples).toEqual(samples);
    const last = samples.at(-1);
    expect(last?.t).toBeGreaterThan(5 * 60);
    expect(last?.t).toBeLessThan(9 * 60);
    expect(last?.distanceM).toBeGreaterThan(distanceM);
  });

  it("gives its rider a profile that agrees with itself", () => {
    const { rider, model } = demoRace();
    const fitted = fitCriticalPower({ best5min: rider.best5minW ?? 0, best20min: rider.best20minW ?? 0 });
    expect(Math.abs(fitted.cp - model.cp)).toBeLessThan(5);
    expect(Math.abs(fitted.wPrime - model.wPrime)).toBeLessThan(2000);
  });
});

describe("the demo in the race engine", () => {
  it("shows the coach at work, then ends by itself", async () => {
    const { tour, engine } = startDemo();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(engine.sourceLabel()).toBe("Demo · made-up race");
    expect(engine.courseContext()?.positionM).toBeGreaterThan(400);
    expect(engine.tourOver).toBe(false);
    await vi.advanceTimersByTimeAsync((tour.samples.length + 30) * 1000);
    expect(engine.progress()).toMatchObject({ remainingM: 0, finished: true });
    expect(engine.tourOver).toBe(true);
    // The climb, the reserve and the last kilometres; nothing over the final sprint, which takes the reserve under 10 %
    // one second before the line, and the end of the ride is not a lost sensor.
    expect(engine.alerts.map((a) => a.rule)).toEqual([
      "climb-ahead", "reserve-below-50", "to-go-2km", "to-go-1km", "reserve-below-25",
    ]);
    expect(engine.session.balancePercent).toBeLessThan(10);
    expect(engine.session.summary().minBalancePercent).toBeGreaterThanOrEqual(0);
    engine.stop();
  });

  it("answers without an AI, from the numbers on screen", async () => {
    const { engine } = startDemo();
    await vi.advanceTimersByTimeAsync(30_000);
    const early = await engine.ask("can I attack?");
    expect(early).toMatchObject({ verdict: "partial", error: "Server unreachable" });
    expect(early.quickText).toMatch(/\d+ W/);
    await vi.advanceTimersByTimeAsync(240_000);
    expect((await engine.ask("can I attack?")).verdict).toBe("no");
    engine.stop();
  });

  it("never writes the race in progress, and is marked as not ridden", async () => {
    const { engine } = startDemo();
    await vi.advanceTimersByTimeAsync(60_000);
    await engine.ask("how am I doing?");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(autosaveRace).not.toHaveBeenCalled();
    // The history leaves these out, whatever writes them.
    expect(isReplaySource(engine.journal().source)).toBe(true);
    engine.stop();
  });

  it("stops where the visitor leaves it", async () => {
    const { engine } = startDemo();
    await vi.advanceTimersByTimeAsync(20_000);
    engine.stop();
    const t = engine.elapsedS();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(engine.elapsedS()).toBe(t);
    expect(engine.tourOver).toBe(false);
  });
});
