import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RaceEngine } from "../app/renderer/src/race/engine";
import { AUTOSAVE_INTERVAL_MS } from "../src/race/resume";
import { RideClock } from "../src/race/rideClock";

const model = { cp: 250, wPrime: 20_000 };
const autosaveRace = vi.fn<() => Promise<void>>();
const phrase = vi.fn<() => Promise<{ text?: string; error?: string; ms: number }>>();
const onChange = vi.fn();
let engine: RaceEngine;

beforeEach(() => {
  vi.useFakeTimers();
  autosaveRace.mockReset().mockResolvedValue(undefined);
  phrase.mockReset();
  onChange.mockReset();
  vi.stubGlobal("window", { coach: { autosaveRace, phrase, onCoachDelta: () => () => undefined } });
  engine = new RaceEngine(model, 1000, { kind: "demo", file: "demo.fit", samples: [], speed: 1 }, onChange);
  engine.readings.set("power", 240, Date.now());
});
afterEach(() => {
  engine.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a disk that fills up during a race", () => {
  it("says the race is no longer saved after two failures, and takes it back once a save works", async () => {
    engine.start();
    await vi.advanceTimersByTimeAsync(1000);
    autosaveRace.mockRejectedValue(new Error("ENOSPC"));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_INTERVAL_MS);
    expect(engine.unsaved).toBe(false);
    onChange.mockClear();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_INTERVAL_MS);
    expect(engine.unsaved).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
    autosaveRace.mockResolvedValue(undefined);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_INTERVAL_MS);
    expect(engine.unsaved).toBe(false);
  });
});

describe("a model that stops answering", () => {
  const failAfter = (ms: number) =>
    phrase.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({ error: "Model too slow", ms }), ms)));
  const ask = async (question: string) => {
    engine.readings.set("power", 240, Date.now());
    const asked = engine.ask(question);
    await vi.advanceTimersByTimeAsync(6000);
    return asked;
  };

  it("is left alone for a minute after two slow failures, then tried again", async () => {
    failAfter(5000);
    await ask("how am I doing?");
    await ask("how am I doing?");
    expect(phrase).toHaveBeenCalledTimes(2);

    const quick = await ask("how am I doing?");
    expect(phrase).toHaveBeenCalledTimes(2);
    expect(quick.ms).toBeLessThan(100);
    expect(quick.text).toBeUndefined();
    expect(quick.quickText).not.toBe("");

    await vi.advanceTimersByTimeAsync(60_000);
    await ask("how am I doing?");
    expect(phrase).toHaveBeenCalledTimes(3);
    // Still slow: paused again at once.
    await ask("how am I doing?");
    expect(phrase).toHaveBeenCalledTimes(3);
  });

  it("keeps being asked when it fails at once: the rider does not wait for it", async () => {
    failAfter(10);
    for (let i = 0; i < 4; i++) await ask("how am I doing?");
    expect(phrase).toHaveBeenCalledTimes(4);
  });
});

describe("the race clock", () => {
  it("adds the time asleep, and ignores small corrections of the wall clock", () => {
    let monotonicS = 100;
    let wallMs = 1_000_000;
    const clock = new RideClock(() => monotonicS, () => wallMs);
    const pass = (s: number, wallS = s) => {
      monotonicS += s;
      wallMs += wallS * 1000;
    };
    pass(10);
    expect(clock.now()).toBeCloseTo(110);
    for (let i = 0; i < 10; i++) {
      pass(1, 2);
      clock.now();
    }
    expect(clock.now()).toBeCloseTo(120);
    pass(1, 1801);
    expect(clock.now()).toBeCloseTo(121 + 1800);
    // The clock set back: time never goes back.
    pass(1, -3600);
    expect(clock.now()).toBeCloseTo(122 + 1800);
  });
});
