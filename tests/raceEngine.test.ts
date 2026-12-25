import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as answerModule from "../src/coach/answer";
import { setLanguage } from "../app/shared/i18n";
import { RaceEngine } from "../app/renderer/src/race/engine";
import * as sensors from "../app/renderer/src/race/liveSensors";
import type { CourseMessage, RaceInProgress } from "../app/shared/api";
import type { ScreenStatus } from "../app/shared/screen";
import type { GameProgress } from "../src/race/gameProgress";
import type { RivalsSnapshot } from "../src/rivals/types";

const model = { cp: 250, wPrime: 20_000 };

function installCoachStub() {
  const autosaveRace = vi.fn(async () => undefined);
  const phrase = vi.fn(async () => ({ text: "Hold steady." }));
  vi.stubGlobal("window", { coach: { autosaveRace, phrase } });
  return { autosaveRace, phrase };
}

function makeDemoEngine(onChange: () => void, phrased = true) {
  const source = { kind: "demo" as const, file: "demo.fit", samples: [], speed: 1 };
  return new RaceEngine(model, 1000, source, onChange, undefined, undefined, undefined, "race", false, undefined, phrased);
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

describe("answers written by the model", () => {
  /** An engine whose model answers `text`, streamed in the given pieces first. */
  function engineAnswering(text: string, partials: string[] = []) {
    const shown: (string | undefined)[] = [];
    let onDelta: (m: { requestId: string; text: string }) => void = () => undefined;
    const phrase = vi.fn(async (_request: unknown, requestId: string) => {
      for (const partial of partials) onDelta({ requestId, text: partial });
      return { text };
    });
    vi.stubGlobal("window", {
      coach: { autosaveRace: async () => undefined, phrase, onCoachDelta: (cb: typeof onDelta) => ((onDelta = cb), () => undefined) },
    });
    const engine: RaceEngine = makeDemoEngine(() => shown.push(engine?.exchanges[0]?.text));
    engine.start();
    engine.readings.set("power", 240, Date.now());
    vi.spyOn(engine, "progress").mockReturnValue({ remainingM: 5000, speedKmh: 40, lagS: 0 });
    return { engine, shown };
  }

  it("shows a faithful answer sentence by sentence", async () => {
    const text = "Yes, go for it. Hold 280 watts to the line.";
    const { engine, shown } = engineAnswering(text, ["Yes, go", "Yes, go for it. Hold 2", text]);
    const ex = await engine.ask("can I do 280 W?");
    engine.stop();
    expect(ex.verdict).toBe("go");
    expect(ex.text).toBe(text);
    expect(shown).toContain("Yes, go for it.");
    // Never a figure cut in the middle.
    expect(shown).not.toContain("Yes, go for it. Hold 2");
  });

  it("keeps no computed answer under the model's when the code had none", async () => {
    const { engine } = engineAnswering("Eat now, little and often.", ["Eat now, little and often."]);
    const ex = await engine.ask("should I eat something now?");
    engine.stop();
    expect(ex.unanswered).toBe(true);
    expect(ex.text).toBe("Eat now, little and often.");
    expect(ex.quickText).toBe(ex.text);
  });

  it("gives the computed answer instead of a sentence with an invented figure", async () => {
    const { engine, shown } = engineAnswering("Yes, go. Push 410 watts to the line.", ["Push 410 watts to the line. And"]);
    const ex = await engine.ask("can I do 280 W?");
    engine.stop();
    expect(ex.text).toBeUndefined();
    expect(ex.quickText).toContain("280 W");
    expect(ex.error).toBeDefined();
    expect(shown.filter(Boolean)).toEqual([]);
  });

  it("gives the computed answer as soon as a sentence is wrong, without waiting for the model to finish", async () => {
    let onDelta: (m: { requestId: string; text: string }) => void = () => undefined;
    const phrase = vi.fn((_request: unknown, requestId: string) => {
      onDelta({ requestId, text: "Yes, go for it. Push four hundred and ten watts. Then" });
      return new Promise<never>(() => undefined);
    });
    vi.stubGlobal("window", {
      coach: { autosaveRace: async () => undefined, phrase, onCoachDelta: (cb: typeof onDelta) => ((onDelta = cb), () => undefined) },
    });
    const engine = makeDemoEngine(vi.fn());
    engine.start();
    engine.readings.set("power", 240, Date.now());
    vi.spyOn(engine, "progress").mockReturnValue({ remainingM: 5000, speedKmh: 40, lagS: 0 });
    const ex = await engine.ask("can I do 280 W?");
    engine.stop();
    expect(ex.ms).toBeDefined();
    expect(ex.text).toBeUndefined();
    expect(ex.quickText).toContain("280 W");
  });

  it("gives the computed answer instead of a yes on a computed no", async () => {
    const { engine } = engineAnswering("Yes, go for it.");
    const ex = await engine.ask("can I do 1800 W?");
    engine.stop();
    expect(ex.verdict).toBe("no");
    expect(ex.text).toBeUndefined();
  });
});

describe("answers without an AI", () => {
  it("are the computed text, at once: nobody is asked, nothing waits and nothing failed", async () => {
    const { phrase } = installCoachStub();
    const waiting: boolean[] = [];
    const engine: RaceEngine = makeDemoEngine(() => waiting.push(engine.exchanges[0]?.ms === undefined), false);
    engine.readings.set("power", 240, Date.now());
    vi.spyOn(engine, "progress").mockReturnValue({ remainingM: 5000, speedKmh: 40, lagS: 0 });

    const ex = await engine.ask("can I do 280 W?");
    expect(phrase).not.toHaveBeenCalled();
    expect(waiting).toEqual([false]);
    expect(ex.verdict).toBe("go");
    expect(ex.quickText).toContain("280 W");
    expect(ex.error).toBeUndefined();
    expect(engine.journal().exchanges).toEqual([expect.objectContaining({ question: "can I do 280 W?", verdict: "go", quickText: ex.quickText })]);
  });
});

describe("distance to go corrected by the rider", () => {
  const START = Date.UTC(2026, 11, 6, 9, 0, 0);
  let onGame: (m: { progress: GameProgress }) => void;
  let onRivals: (s: RivalsSnapshot) => void;
  const game = (distanceM: number, over: Partial<GameProgress> = {}): GameProgress => ({
    distanceM, speedKmh: 36, trendSpeedKmh: 36, lastSampleMs: Date.now(), rideStartMs: START, ...over,
  });
  const sauce = (remainingM: number) => ({ updatedAtMs: Date.now(), nearby: [], self: { remainingM, speedKmh: 36 } }) as unknown as RivalsSnapshot;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    vi.stubGlobal("window", {
      coach: {
        autosaveRace: async () => undefined,
        onCoachDelta: () => () => undefined,
        onGameProgress: (cb: typeof onGame) => ((onGame = cb), () => undefined),
        onScreenReading: () => () => undefined,
        onScreenStatus: () => () => undefined,
        screenStatus: async () => ({ state: "idle" }),
        onRivals: (cb: typeof onRivals) => ((onRivals = cb), () => undefined),
        onCourse: () => () => undefined,
        getLiveGame: async () => ({}),
      },
    });
  });
  afterEach(() => vi.useRealTimers());

  const raceEngine = () => {
    const engine = new RaceEngine(model, 20_000, { kind: "sensors" }, () => undefined);
    engine.start();
    return engine;
  };
  const remainingKm = (engine: RaceEngine) => (engine.progress()?.remainingM ?? Number.NaN) / 1000;

  it("wins over the figure from Sauce, and keeps going down", () => {
    const engine = raceEngine();
    onGame({ progress: game(0) });
    onRivals(sauce(18_000));
    expect(remainingKm(engine)).toBeCloseTo(18);
    engine.calibrateRemainingKm(5);
    expect(remainingKm(engine)).toBeCloseTo(5);
    vi.advanceTimersByTime(10_000);
    onRivals(sauce(17_900));
    onGame({ progress: game(100) });
    expect(remainingKm(engine)).toBeCloseTo(4.9);
    engine.stop();
  });

  it("still follows Sauce after a restart when the game started another ride, without a correction by the rider", () => {
    const before = raceEngine();
    onGame({ progress: game(2000, { rideStartMs: START - 600_000 }) });
    vi.advanceTimersByTime(5000);
    // The warm-up is over, the event begins: another ride file.
    onGame({ progress: game(50, { rideStartMs: Date.now() - 5000 }) });
    onRivals(sauce(12_000));
    expect(remainingKm(before)).toBeCloseTo(12);
    const state = JSON.parse(JSON.stringify(before.inProgress())) as RaceInProgress;
    before.stop();
    const engine = new RaceEngine(model, 20_000, { kind: "sensors" }, () => undefined, undefined, undefined, undefined, "race", false, { state, gap: { unavailable: "no-game-file" } });
    engine.start();
    onGame({ progress: game(100, { rideStartMs: state.resume.rideStartMs }) });
    onRivals(sauce(11_950));
    expect(remainingKm(engine)).toBeCloseTo(11.95);
    engine.stop();
  });

  it("goes down at the recent speed while the game writes nothing, then follows the game again", () => {
    const engine = raceEngine();
    onGame({ progress: game(10_000) });
    vi.advanceTimersByTime(120_000);
    // The game's distance is too old to be used.
    expect(engine.progress()).toBeUndefined();
    engine.calibrateRemainingKm(3);
    expect(remainingKm(engine)).toBeCloseTo(3);
    vi.advanceTimersByTime(100_000);
    // 100 s at 36 km/h.
    expect(engine.progress()).toMatchObject({ estimated: true });
    expect(remainingKm(engine)).toBeCloseTo(2);
    onGame({ progress: game(12_300) });
    expect(remainingKm(engine)).toBeCloseTo(2);
    expect(engine.progress()?.estimated).toBeUndefined();
    vi.advanceTimersByTime(10_000);
    onGame({ progress: game(12_500) });
    expect(remainingKm(engine)).toBeCloseTo(1.8);
    engine.stop();
  });

  it("does not take the file of last week's ride for the ride just joined", () => {
    // Joined before the game's first write: only the recovery copy of an earlier ride is there.
    const engine = new RaceEngine(model, 20_000, { kind: "sensors", fromRideStart: true }, () => undefined);
    engine.start();
    const lastWeek = START - 7 * 86_400_000;
    onGame({ progress: game(31_000, { lastSampleMs: lastWeek, rideStartMs: lastWeek - 3_600_000 }) });
    vi.advanceTimersByTime(40_000);
    expect(engine.elapsedS()).toBeCloseTo(40);
    onGame({ progress: game(500, { rideStartMs: START - 10_000 }) });
    expect(engine.elapsedS()).toBeCloseTo(50);
    expect(remainingKm(engine)).toBeCloseTo(19.5);
    // The finish learned from the game's log still counts for this race.
    expect(engine.inProgress().resume.finishLine?.manual).not.toBe(true);
    engine.stop();
  });

  it("stays as typed without a speed, then catches up once one is known", () => {
    const engine = raceEngine();
    engine.calibrateRemainingKm(8);
    vi.advanceTimersByTime(30_000);
    expect(engine.progress()).toMatchObject({ remainingM: 8000, still: true });
    // Not where the rider is: a race resumed later would offer it as the distance to go.
    expect(engine.inProgress().resume).toMatchObject({ manualRemainingM: 8000 });
    expect(engine.inProgress().resume).not.toHaveProperty("remainingM");
    onGame({ progress: game(5000) });
    expect(remainingKm(engine)).toBeCloseTo(7.7);
    expect(engine.progress()).not.toHaveProperty("still");
    expect(engine.inProgress().resume.remainingM).toBeCloseTo(7700);
    engine.stop();
  });
});

describe("a game that falls silent, or starts another ride", () => {
  const START = Date.UTC(2026, 11, 6, 9, 0, 0);
  let onGame: (m: { progress: GameProgress }) => void;
  let onStatus: (s: ScreenStatus) => void;
  let onCourse: (c: CourseMessage) => void;
  let onPower: Parameters<typeof sensors.onValue>[0];

  beforeEach(() => {
    vi.useFakeTimers({ now: START });
    vi.stubGlobal("window", {
      coach: {
        autosaveRace: async () => undefined,
        onCoachDelta: () => () => undefined,
        onGameProgress: (cb: typeof onGame) => ((onGame = cb), () => undefined),
        onScreenReading: () => () => undefined,
        onScreenStatus: (cb: typeof onStatus) => ((onStatus = cb), () => undefined),
        screenStatus: () => new Promise(() => undefined),
        onRivals: () => () => undefined,
        onCourse: (cb: typeof onCourse) => ((onCourse = cb), () => undefined),
        getLiveGame: async () => ({}),
      },
    });
    vi.spyOn(sensors, "onValue").mockImplementation((cb) => ((onPower = cb), () => undefined));
  });
  afterEach(() => vi.useRealTimers());

  /** A race of 11 km, 6 km ridden, in a game whose distance only goes on at the recent speed from then on. */
  function silentRace(listed = true) {
    const engine = new RaceEngine(model, 11_000, { kind: "sensors" }, () => undefined);
    engine.start();
    onStatus({ state: "idle", ...(listed && { game: "zwift" }) });
    const game = { speedKmh: 36, trendSpeedKmh: 36, rideStartMs: START };
    const at = (distanceM: number, estimated = true) => onGame({ progress: { ...game, distanceM, lastSampleMs: Date.now(), estimated } });
    at(0, false);
    at(6000, false);
    let s = 0;
    const goOn = (seconds: number, watts?: number) => {
      for (let i = 0; i < seconds; i++) {
        vi.advanceTimersByTime(1000);
        if (watts !== undefined) onPower("power", watts, performance.now() / 1000);
        at(6000 + 10 * ++s);
      }
      return (engine.progress()?.remainingM ?? Number.NaN) / 1000;
    };
    return { engine, at, goOn };
  }

  it("leaves a rider who stopped pedalling where they stand", () => {
    const { engine, at, goOn } = silentRace();
    // Still riding: the distance goes on at the recent speed.
    expect(goOn(60, 230)).toBeCloseTo(4.4);
    const stopped = goOn(60, 0);
    expect(stopped).toBeGreaterThan(4);
    expect(goOn(600, 0)).toBeCloseTo(stopped);
    expect(engine.progress()).toMatchObject({ estimated: true, speedKmh: 0 });
    // Back on the bike, then followed by the game again.
    expect(goOn(30, 200)).toBeCloseTo(stopped - 0.3);
    at(6700, false);
    expect(engine.progress()?.remainingM).toBeCloseTo(4300);
    engine.stop();
    expect(engine.journal().road?.distanceM).toBe(6700);
  });

  it("does not ride on in a game that was closed", () => {
    const { engine, goOn } = silentRace();
    expect(goOn(20)).toBeCloseTo(4.8);
    onStatus({ state: "idle" });
    expect(goOn(600)).toBeCloseTo(4.8);
    engine.stop();
  });

  it("rides on in a game that the list of running programs never showed", () => {
    // The system can refuse that list, and Sauce can run next to a game on another computer.
    const { engine, goOn } = silentRace(false);
    expect(engine.game).toBe("zwift");
    onStatus({ state: "idle" });
    expect(goOn(60)).toBeCloseTo(4.4);
    engine.stop();
  });

  /** Another ride begins in the game: Borduro hears of it once its file is written, 40 s later. */
  const nextRide = (engine: RaceEngine) => {
    const rideStartMs = Date.now();
    vi.advanceTimersByTime(40_000);
    const at = (distanceM: number, over: Partial<GameProgress> = {}) => {
      onGame({ progress: { distanceM, speedKmh: 36, trendSpeedKmh: 36, lastSampleMs: Date.now(), rideStartMs, ...over } });
      return (engine.progress()?.remainingM ?? Number.NaN) / 1000;
    };
    return { rideStartMs, at };
  };

  it("counts the race from the start of the next ride once the rider ended the one under way", () => {
    // A warm-up, the cool-down of the race before, or a race given up.
    const { engine, at } = silentRace();
    at(6400, false);
    onGame({ progress: { distanceM: 6400, speedKmh: 0, trendSpeedKmh: 0, lastSampleMs: Date.now(), rideStartMs: START, saved: true } });
    vi.advanceTimersByTime(120_000);
    const next = nextRide(engine);
    expect(next.at(400)).toBeCloseTo(10.6);
    // The finish line of that ride is learned as in any other race.
    onCourse({ rideStartMs: next.rideStartMs, route: { name: "Loop", routeM: 10_000, leadinM: 1000 }, finish: { finishM: 10_480, nominalM: 11_000, basis: "learned", completions: 0 } });
    for (let s = 1; s <= 60; s++) {
      vi.advanceTimersByTime(1000);
      next.at(400 + 10 * s);
    }
    expect(next.at(1000)).toBeCloseTo(9.48);
    engine.stop();
    expect(engine.journal().road?.distanceM).toBe(1000);
  });

  it("goes on from the first metre of the next ride after a crash", () => {
    const { engine } = silentRace();
    // The game is open again, on its menu: the ride ended where it was last written.
    onGame({ progress: { distanceM: 6010, speedKmh: 0, trendSpeedKmh: 0, lastSampleMs: Date.now(), rideStartMs: START, saved: true, cut: true } });
    expect(engine.progress()?.remainingM).toBeCloseTo(4990);
    vi.advanceTimersByTime(120_000);
    const next = nextRide(engine);
    expect(next.at(400)).toBeCloseTo(4.59);
    engine.stop();
  });

  /** One minute of an 11 km race at 230 W, with alerts. */
  function minuteOfRace(inZwift = true) {
    const engine = new RaceEngine(model, 11_000, { kind: "sensors" }, () => undefined, undefined, undefined, undefined, "race", true);
    engine.start();
    onStatus({ state: "idle", game: "zwift" });
    let last: GameProgress = { distanceM: 0, speedKmh: 36, trendSpeedKmh: 36, rideStartMs: START, lastSampleMs: START };
    const pedal = (seconds: number, watts: number, inGame = false) => {
      for (let s = 0; s < seconds; s++) {
        vi.advanceTimersByTime(1000);
        engine.readings.set("power", watts, Date.now());
        engine.readings.set("hr", 150, Date.now());
        onPower("power", watts, performance.now() / 1000);
        if (inGame) onGame({ progress: (last = { ...last, distanceM: last.distanceM + 10, lastSampleMs: Date.now() }) });
      }
    };
    pedal(60, 230, inZwift);
    return { engine, pedal, leave: () => onGame({ progress: { ...last, saved: true } }), close: () => onStatus({ state: "idle" }) };
  }

  it.each([
    { rider: "left the ride for the menu", inZwift: true, how: "leave", said: [] },
    { rider: "closed the game", inZwift: true, how: "close", said: [] },
    { rider: "races in a game Borduro does not read, with Zwift closed", inZwift: false, how: "close", said: ["power-lost", "hr-lost"] },
  ] as const)("speaks of a trainer switched off only to a rider who still races: one who $rider", ({ inZwift, how, said }) => {
    const race = minuteOfRace(inZwift);
    race[how]();
    vi.advanceTimersByTime(600_000);
    race.engine.stop();
    for (const key of ["power", "hr"] as const) sensors.liveReadings.clear(key);
    expect(race.engine.alerts.map((a) => a.rule)).toEqual(said);
  });

  it.each(["leave", "close"] as const)("measures a race given up to where the rider left it (%s)", (how) => {
    const race = minuteOfRace();
    race[how]();
    race.pedal(120, 80);
    race.engine.stop();
    for (const key of ["power", "hr"] as const) sensors.liveReadings.clear(key);
    const { summary, road } = race.engine.journal();
    expect(Math.abs((summary.avgPower ?? 0) - 230)).toBeLessThanOrEqual(5);
    expect(Math.abs(summary.durationS - 60)).toBeLessThanOrEqual(2);
    expect(Math.abs((road?.distanceM ?? 0) - 600)).toBeLessThanOrEqual(10);
  });

  /** A race of 1 km ridden at 300 W, then `coolDownS` seconds at 100 W past the finish. */
  function raceWithCoolDown(coolDownS: number) {
    const engine = new RaceEngine(model, 1000, { kind: "sensors" }, () => undefined);
    engine.start();
    const rideStartMs = Date.now();
    const at = (s: number, watts: number) => {
      vi.advanceTimersByTime(1000);
      onPower("power", watts, performance.now() / 1000);
      onGame({ progress: { distanceM: 10 * s, speedKmh: 36, trendSpeedKmh: 36, rideStartMs, lastSampleMs: Date.now() } });
    };
    for (let s = 0; s <= 100 + coolDownS; s++) at(s, s <= 100 ? 300 : 100);
    return { engine, at, rideStartMs };
  }

  it("leaves the cool-down out of the summary and the curves", () => {
    const { engine } = raceWithCoolDown(300);
    const atFinish = engine.journal();
    expect(atFinish.summary.avgPower).toBe(300);
    expect(Math.abs(atFinish.summary.durationS - 100)).toBeLessThanOrEqual(2);
    expect(atFinish.trace?.power.every((watts) => watts === 300)).toBe(true);
    // Still so in the race saved at the end, and in one resumed after the finish.
    const state = JSON.parse(JSON.stringify(engine.inProgress())) as RaceInProgress;
    engine.stop();
    expect(engine.journal()).toEqual(atFinish);
    const resumed = new RaceEngine(model, 1000, { kind: "sensors" }, () => undefined, undefined, undefined, undefined, "race", false, { state, gap: { unavailable: "no-game-file" } });
    resumed.start();
    for (let s = 0; s < 60; s++) {
      vi.advanceTimersByTime(1000);
      onPower("power", 80, performance.now() / 1000);
    }
    resumed.stop();
    expect(resumed.journal()).toMatchObject({ summary: atFinish.summary, trace: atFinish.trace });
  });

  it("measures the race to the end when the distance typed was too short", () => {
    const { engine, at } = raceWithCoolDown(0);
    for (let s = 101; s <= 110; s++) at(s, 300);
    // The rider corrects it, 100 m past what Borduro took for the finish.
    engine.calibrateRemainingKm(0.4);
    for (let s = 111; s <= 150; s++) at(s, 400);
    for (let s = 151; s <= 200; s++) at(s, 100);
    engine.stop();
    const { summary, trace } = engine.journal();
    expect(Math.abs(summary.durationS - 150)).toBeLessThanOrEqual(2);
    expect(trace?.power.at(-1)).toBe(400);
  });

  it("measures the race to the game's own line when it lies past the distance typed", () => {
    const { engine, at, rideStartMs } = raceWithCoolDown(0);
    const route = { name: "Loop", routeM: 900, leadinM: 100 };
    for (let s = 101; s <= 200; s++) {
      // Route complete at 1160 m, when 1000 m were expected.
      const done = s >= 116;
      onCourse({ rideStartMs, route, finish: { finishM: done ? 1160 : 1000, nominalM: 1000, basis: done ? "complete" : "nominal", completions: done ? 1 : 0 } });
      at(s, done ? 100 : 400);
    }
    engine.stop();
    const { summary, trace, road } = engine.journal();
    expect(Math.abs(summary.durationS - 116)).toBeLessThanOrEqual(2);
    expect(trace?.power.at(-2)).toBe(400);
    expect(Math.abs((road?.distanceM ?? 0) - 1160)).toBeLessThanOrEqual(20);
  });

  it("goes on in the ride found after a restart, whether its distance starts again from zero or not", () => {
    const { engine: before } = silentRace();
    const state = JSON.parse(JSON.stringify(before.inProgress())) as RaceInProgress;
    before.stop();
    vi.advanceTimersByTime(180_000);
    for (const [distanceM, remainingKm] of [[400, 4.6], [6400, 4.6]] as const) {
      const engine = new RaceEngine(model, 11_000, { kind: "sensors" }, () => undefined, undefined, undefined, undefined, "race", false, { state, gap: { unavailable: "no-game-file" } });
      engine.start();
      expect(nextRide(engine).at(distanceM)).toBeCloseTo(remainingKm);
      engine.stop();
    }
  });
});
