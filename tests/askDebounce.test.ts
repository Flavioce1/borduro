import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PhraseMessage } from "../app/shared/api";
import { RaceEngine } from "../app/renderer/src/race/engine";
import { fitCriticalPower } from "../src/engine/criticalPower";
import type { RivalsSnapshot } from "../src/rivals/types";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("RaceEngine.ask repeat guard", () => {
  const model = fitCriticalPower({ best5min: 330, best20min: 280 });
  const originalWindow = (globalThis as { window?: unknown }).window;
  let phrase: ReturnType<typeof vi.fn<() => Promise<PhraseMessage>>>;
  let emitRivals: ((snap: RivalsSnapshot) => void) | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T10:00:00.000Z"));
    phrase = vi.fn<() => Promise<PhraseMessage>>();
    emitRivals = undefined;
    (globalThis as { window: unknown }).window = {
      coach: {
        phrase,
        autosaveRace: vi.fn().mockResolvedValue(undefined),
        onCoachDelta: () => () => undefined,
        onGameProgress: () => () => undefined,
        onScreenReading: () => () => undefined,
        onScreenStatus: () => () => undefined,
        screenStatus: async () => ({ state: "idle" }),
        onRivals: (cb: (snap: RivalsSnapshot) => void) => {
          emitRivals = cb;
          return () => {
            emitRivals = undefined;
          };
        },
        onCourse: () => () => undefined,
        getLiveGame: () => Promise.resolve({}),
      },
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window: unknown }).window = originalWindow;
  });

  const makeEngine = (withRivals = false, phrased = true) => {
    const onChange = vi.fn();
    const engine = new RaceEngine(
      model,
      20_000,
      withRivals ? { kind: "sensors" } : { kind: "demo", file: "test.fit", samples: [], speed: 1 },
      onChange, undefined, undefined, undefined, "race", false, undefined, phrased,
    );
    if (withRivals) {
      engine.start();
      emitRivals?.({
        source: "sauce",
        updatedAtMs: Date.now(),
        nearby: [
          { id: "rider-1", name: "Alex", firstName: "Alex", gapS: 2, powerW: 250, avgPowerW: 245 },
          { id: "rider-2", name: "Alex", firstName: "Alex", gapS: 4, powerW: 320, avgPowerW: 310 },
        ],
      });
    }
    engine.readings.set("power", 250, Date.now());
    return { engine, onChange };
  };

  it("ignores the same question asked again within 1.5 s while its answer is still pending", async () => {
    const first = deferred<PhraseMessage>();
    phrase.mockReturnValueOnce(first.promise);
    const { engine, onChange } = makeEngine();

    const p1 = engine.ask("how am I doing?");
    const changesAfterFirst = onChange.mock.calls.length;

    vi.advanceTimersByTime(250);
    const p2 = engine.ask("  How am I doing? ");
    const ex2 = await p2;

    expect(phrase).toHaveBeenCalledTimes(1);
    expect(engine.exchanges).toHaveLength(1);
    expect(ex2).toBe(engine.exchanges[0]);
    expect(onChange).toHaveBeenCalledTimes(changesAfterFirst);

    first.resolve({ text: "Hold for now.", ms: 100 });
    const ex1 = await p1;
    expect(ex1).toBe(ex2);
    expect(ex1.text).toBe("Hold for now.");
  });

  it("shows the name of a rider around during the race, and never saves it", async () => {
    phrase.mockResolvedValue({ text: "Stay with them.", ms: 100 });
    const { engine } = makeEngine(true);
    await engine.ask("how strong is Alex?");
    await engine.ask("how long can I hold this?");
    expect(engine.exchanges.map((e) => e.question)).toEqual(["how long can I hold this?", "how strong is Alex?"]);
    expect(engine.journal().exchanges.map((e) => e.question)).toEqual(["how strong is the rider?", "how long can I hold this?"]);
    engine.stop();
  });

  it("gives a rider who feels unwell the answer of the code, without asking the model", async () => {
    const { engine } = makeEngine();
    const answer = await engine.ask("I feel dizzy, can I attack?");
    expect(phrase).not.toHaveBeenCalled();
    expect(answer).toMatchObject({ quickText: expect.stringMatching(/^Stop riding now/) });
    expect(answer.refused).toBeUndefined();
    expect(answer.ms).toBeDefined();
  });

  it("does not take back \"stop riding now\" when the rider asks to push within the next minutes", async () => {
    phrase.mockResolvedValue({ error: "No model in this test", ms: 1 });
    const { engine } = makeEngine();
    const askLater = (minutes: number, question: string) => {
      vi.advanceTimersByTime(minutes * 60_000);
      engine.readings.set("power", 250, Date.now());
      return engine.ask(question);
    };
    await engine.ask("my chest hurts");
    // The reserve is full: "Yes: 200 W doesn't drain your reserve." was the answer.
    expect((await askLater(1, "can I hold 200 W?")).quickText).toMatch(/^Stop riding now/);
    expect((await askLater(1, "how am I doing?")).quickText).toMatch(/^Reserve/);
    expect((await askLater(1, "can I attack?")).quickText).toMatch(/^Stop riding now/);
    // Five minutes after the rider's words, not after the last question.
    expect((await askLater(2, "can I hold 200 W?")).verdict).toBe("go");
  });

  it("sends a different question while the first answer is still pending", async () => {
    const first = deferred<PhraseMessage>();
    const second = deferred<PhraseMessage>();
    phrase.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { engine } = makeEngine();

    const p1 = engine.ask("how am I doing?");
    vi.advanceTimersByTime(250);
    const p2 = engine.ask("how long can I hold this?");

    expect(phrase).toHaveBeenCalledTimes(2);
    expect(engine.exchanges).toHaveLength(2);

    first.resolve({ text: "Good.", ms: 100 });
    second.resolve({ text: "Yes.", ms: 100 });
    await Promise.all([p1, p2]);
  });

  it("sends the same question text when targetRiderId differs", async () => {
    const first = deferred<PhraseMessage>();
    const second = deferred<PhraseMessage>();
    phrase.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { engine } = makeEngine(true);

    try {
      const p1 = engine.ask("how strong is Alex?", { targetRiderId: "rider-1" });
      vi.advanceTimersByTime(250);
      const p2 = engine.ask("how strong is Alex?", { targetRiderId: "rider-2" });

      expect(phrase).toHaveBeenCalledTimes(2);
      expect(engine.exchanges).toHaveLength(2);

      first.resolve({ text: "Steady.", ms: 100 });
      second.resolve({ text: "Strong.", ms: 100 });
      await Promise.all([p1, p2]);
    } finally {
      engine.stop();
    }
  });

  it("allows repeating the same question after 1.5 s even if the previous answer is still pending", async () => {
    const first = deferred<PhraseMessage>();
    const second = deferred<PhraseMessage>();
    phrase.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { engine } = makeEngine();

    const p1 = engine.ask("how am I doing?");
    vi.advanceTimersByTime(1500);
    const p2 = engine.ask("how am I doing?");

    expect(phrase).toHaveBeenCalledTimes(2);
    expect(engine.exchanges).toHaveLength(2);

    first.resolve({ text: "Old.", ms: 100 });
    second.resolve({ text: "New.", ms: 100 });
    await Promise.all([p1, p2]);
  });

  it("allows repeating the same question once the previous answer has finished", async () => {
    phrase
      .mockResolvedValueOnce({ text: "First.", ms: 100 })
      .mockResolvedValueOnce({ text: "Second.", ms: 100 });
    const { engine } = makeEngine();

    const ex1 = await engine.ask("how am I doing?");
    vi.advanceTimersByTime(500);
    const ex2 = await engine.ask("how am I doing?");

    expect(phrase).toHaveBeenCalledTimes(2);
    expect(engine.exchanges).toHaveLength(2);
    expect(ex2).not.toBe(ex1);
  });

  it("answers a double click once without an AI, whose answers are never pending", async () => {
    const { engine } = makeEngine(false, false);
    const first = await engine.ask("can I attack?");
    vi.advanceTimersByTime(180);
    expect(await engine.ask("can I attack?")).toBe(first);
    expect(engine.exchanges).toHaveLength(1);

    // Another question at once, then the same one later: both are asked.
    await engine.ask("how am I doing?");
    vi.advanceTimersByTime(500);
    await engine.ask("how am I doing?");
    expect(engine.exchanges.map((e) => e.question)).toEqual(["how am I doing?", "how am I doing?", "can I attack?"]);
    expect(phrase).not.toHaveBeenCalled();
  });

  it("asks again after the clock of the computer went back", async () => {
    const { engine } = makeEngine(false, false);
    await engine.ask("can I attack?");
    vi.setSystemTime(Date.now() - 60_000);
    await engine.ask("can I attack?");
    expect(engine.exchanges).toHaveLength(2);
  });
});
