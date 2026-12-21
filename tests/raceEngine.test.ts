import { afterEach, describe, expect, it, vi } from "vitest";
import * as answerModule from "../src/coach/answer";
import { setLanguage } from "../app/shared/i18n";
import { RaceEngine } from "../app/renderer/src/race/engine";

const model = { cp: 250, wPrime: 20_000 };

function installCoachStub() {
  const autosaveRace = vi.fn(async () => undefined);
  const phrase = vi.fn(async () => ({ text: "Hold steady." }));
  vi.stubGlobal("window", { coach: { autosaveRace, phrase } });
  return { autosaveRace, phrase };
}

function makeDemoEngine(onChange: () => void) {
  return new RaceEngine(model, 1000, { kind: "demo", file: "demo.fit", samples: [], speed: 1 }, onChange);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setLanguage("en");
});

describe("RaceEngine.ask", () => {
  it("answers 'what power can I hold?' at the finish without rejecting", async () => {
    installCoachStub();
    const onChange = vi.fn();
    const engine = makeDemoEngine(onChange);
    engine.readings.set("power", 240, Date.now());
    vi.spyOn(engine, "progress").mockReturnValue({ remainingM: 0, speedKmh: 36, lagS: 0, finished: true });

    const ex = await engine.ask("what power can I hold?");
    expect(ex.refused).toBeUndefined();
    expect(ex.error).toBeUndefined();
    expect(ex.quickText).toContain("20 min");
    expect(ex.ms).toBeGreaterThanOrEqual(0);
    expect(engine.exchanges[0]).toBe(ex);
    expect(onChange).toHaveBeenCalled();
  });

  it("turns a preparation error into a logged, visible answer instead of rejecting", async () => {
    const { autosaveRace } = installCoachStub();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(answerModule, "prepareAnswer").mockImplementation(() => {
      throw new Error("boom");
    });

    const onChange = vi.fn();
    const engine = makeDemoEngine(onChange);
    const ex = await engine.ask("what power can I hold?");

    expect(ex.refused).toBe(true);
    expect(ex.quickText).toBe("Could not compute an answer.");
    expect(ex.error).toBeUndefined();
    expect(ex.ms).toBeGreaterThanOrEqual(0);
    expect(engine.exchanges[0]).toBe(ex);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(autosaveRace).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0]?.[1]).toBeInstanceOf(Error);
  });

  it("uses the French fallback when preparation fails in French", async () => {
    installCoachStub();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(answerModule, "prepareAnswer").mockImplementation(() => {
      throw new Error("boom");
    });
    setLanguage("fr");

    const engine = makeDemoEngine(vi.fn());
    const ex = await engine.ask("quelle puissance je peux tenir ?");

    expect(ex.refused).toBe(true);
    expect(ex.quickText).toBe("Impossible de calculer une réponse.");
  });
});
