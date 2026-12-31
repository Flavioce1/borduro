import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RaceEngine } from "../app/renderer/src/race/engine";
import type { RaceInProgress } from "../app/shared/api";
import { AlertMonitor, reserveLowRule, milestoneRule, type AlertInput } from "../src/coach/alerts";
import { RaceSession } from "../src/live/session";
import type { GameProgress } from "../src/race/gameProgress";
import type { ScreenReading } from "../src/screen/tracker";
import {
  AUTOSAVE_INTERVAL_MS,
  AutosaveThrottle,
  fillGap,
  GAME_FILE_FRESH_S,
  recordedPower,
  remainingNowM,
  RESUME_MAX_S,
  RESUME_RECENT_S,
  resumeDecision,
  type TimedPower,
} from "../src/race/resume";
import { FinishLine, type FinishEstimate } from "../src/race/routeFinish";
import type { RouteKey } from "../src/race/course";

const model = { cp: 250, wPrime: 20_000 };

describe("autosave throttling", () => {
  it("saves at the start, then at most every interval while nothing happens", () => {
    const throttle = new AutosaveThrottle();
    expect(throttle.due(0, "tick")).toBe(true);
    expect(throttle.due(1000, "tick")).toBe(false);
    expect(throttle.due(AUTOSAVE_INTERVAL_MS - 1, "tick")).toBe(false);
    expect(throttle.due(AUTOSAVE_INTERVAL_MS, "tick")).toBe(true);
  });

  it("saves an exchange or an alert at once, and the interval starts again from it", () => {
    const throttle = new AutosaveThrottle();
    throttle.due(0, "tick");
    expect(throttle.due(500, "event")).toBe(true);
    expect(throttle.due(600, "event")).toBe(true);
    expect(throttle.due(AUTOSAVE_INTERVAL_MS, "tick")).toBe(false);
    expect(throttle.due(600 + AUTOSAVE_INTERVAL_MS, "tick")).toBe(true);
  });

  it("goes on saving when the computer's clock is set back", () => {
    const throttle = new AutosaveThrottle();
    throttle.due(7200_000, "tick");
    expect(throttle.due(3600_000, "tick")).toBe(true);
    expect(throttle.due(3601_000, "tick")).toBe(false);
  });

  it("keeps the interval between 10 and 15 seconds", () => {
    expect(AUTOSAVE_INTERVAL_MS).toBeGreaterThanOrEqual(10_000);
    expect(AUTOSAVE_INTERVAL_MS).toBeLessThanOrEqual(15_000);
  });
});

describe("resume decision", () => {
  const nowMs = Date.UTC(2026, 11, 7, 18, 0, 0);
  const rideStartMs = nowMs - 3600_000;
  const minutes = (m: number) => m * 60_000;

  it("resumes a race saved a few minutes ago, whatever the game does", () => {
    expect(resumeDecision({ nowMs, savedAtMs: nowMs - minutes(3) })).toEqual({ resumable: true, reason: "recent" });
    expect(resumeDecision({ nowMs, savedAtMs: nowMs - RESUME_RECENT_S * 1000 })).toEqual({ resumable: true, reason: "recent" });
    // A clock set back after the save counts as just saved.
    expect(resumeDecision({ nowMs, savedAtMs: nowMs + 5000 }).resumable).toBe(true);
  });

  it("does not resume an older race when nothing says the ride goes on", () => {
    expect(resumeDecision({ nowMs, savedAtMs: nowMs - minutes(25), rideStartMs })).toEqual({ resumable: false, reason: "stale" });
    expect(resumeDecision({ nowMs, savedAtMs: nowMs - minutes(25) })).toEqual({ resumable: false, reason: "stale" });
  });

  it("resumes an older race while the game is still writing the same ride's file", () => {
    const gameFile = { startMs: rideStartMs, mtimeMs: nowMs - 30_000, recording: true };
    expect(resumeDecision({ nowMs, savedAtMs: nowMs - minutes(25), rideStartMs, gameFile })).toEqual({ resumable: true, reason: "game-file-growing" });
  });

  it("does not take another ride, a saved ride or a file that stopped growing for the race's ride", () => {
    const savedAtMs = nowMs - minutes(25);
    const growing = { startMs: rideStartMs, mtimeMs: nowMs - 30_000, recording: true };
    expect(resumeDecision({ nowMs, savedAtMs, rideStartMs, gameFile: { ...growing, startMs: rideStartMs + 60_000 } }).resumable).toBe(false);
    expect(resumeDecision({ nowMs, savedAtMs, rideStartMs, gameFile: { ...growing, recording: false } }).resumable).toBe(false);
    expect(resumeDecision({ nowMs, savedAtMs, rideStartMs, gameFile: { ...growing, mtimeMs: nowMs - (GAME_FILE_FRESH_S + 1) * 1000 } }).resumable).toBe(false);
    // Without the race's ride, a growing file proves nothing.
    expect(resumeDecision({ nowMs, savedAtMs, gameFile: growing }).resumable).toBe(false);
  });

  it("stops offering a race saved hours ago even if the game still records", () => {
    const gameFile = { startMs: rideStartMs, mtimeMs: nowMs - 10_000, recording: true };
    expect(resumeDecision({ nowMs, savedAtMs: nowMs - (RESUME_MAX_S + 60) * 1000, rideStartMs, gameFile }).resumable).toBe(false);
  });
});

describe("distance to go at resume", () => {
  const saved = { raceDistanceM: 30_000, correctionM: -120, startDistanceM: 2000, rideStartMs: 1000, remainingM: 14_200 };

  it("uses the game's latest distance on the same ride", () => {
    expect(remainingNowM(saved, { startMs: 1000, distanceM: 20_000 })).toBe(30_000 - 120 - 18_000);
    expect(remainingNowM(saved, { startMs: 1000, distanceM: 40_000 })).toBe(0);
  });

  it("falls back on the distance saved with the race", () => {
    expect(remainingNowM(saved)).toBe(14_200);
    expect(remainingNowM(saved, { startMs: 2000, distanceM: 20_000 })).toBe(14_200);
    expect(remainingNowM({ ...saved, startDistanceM: undefined }, { startMs: 1000, distanceM: 20_000 })).toBe(14_200);
  });
});

/** A session that rode 10 minutes at 300 W (W′ drained by 50 J/s), its last sample at t = 600. */
function riddenSession(): RaceSession {
  const session = new RaceSession(model);
  for (let t = 0; t <= 600; t++) session.addPower(t < 300 ? 200 : 300, t);
  return session;
}

describe("session snapshot", () => {
  it("carries the reserve and the summary over a restart", () => {
    const before = riddenSession();
    const saved = before.snapshot();
    expect(saved.lastT).toBe(600);
    const after = new RaceSession(model);
    after.restore(saved, 5000);
    expect(after.balanceJ).toBeCloseTo(before.balanceJ, 6);
    expect(after.summary()).toEqual(before.summary());
    // The averages need fresh samples: the history is not kept.
    expect(after.average(30)).toBeUndefined();
    after.addPower(300, 5001);
    expect(after.summary().durationS).toBeCloseTo(601, 6);
    expect(after.balanceJ).toBeCloseTo(before.balanceJ - 50, 6);
  });

  it("counts a pause after the restore as a gap, not as riding", () => {
    const session = new RaceSession(model);
    session.restore(riddenSession().snapshot(), 100);
    const balance = session.balanceJ;
    session.addPower(400, 130);
    expect(session.balanceJ).toBe(balance);
    expect(session.summary().gapS).toBe(30);
  });
});

describe("W′ gap filled from the game's ride file", () => {
  const savedAtMs = Date.UTC(2026, 11, 7, 18, 0, 0);
  /** Session clock: 1000 s at the save. */
  const toT = (ms: number) => 1000 + (ms - savedAtMs) / 1000;
  const seconds = (from: number, to: number, power: number): TimedPower[] =>
    Array.from({ length: to - from + 1 }, (_, i) => ({ atMs: savedAtMs + (from + i) * 1000, power }));

  function restored() {
    const session = new RaceSession(model);
    session.restore(riddenSession().snapshot(), toT(savedAtMs));
    return session;
  }

  it("replays the recorded power through the W′ model", () => {
    const session = restored();
    const start = session.balanceJ;
    const nowMs = savedAtMs + 60_000;
    const report = fillGap(session, savedAtMs, seconds(1, 60, 350), nowMs, toT);
    expect(session.balanceJ).toBeCloseTo(start - 100 * 60, 6);
    expect(report).toEqual({ fromMs: savedAtMs, toMs: nowMs, filledS: 60, missingS: 0, lastSampleMs: savedAtMs + 60_000 });
    expect(session.summary().minBalancePercent).toBeCloseTo(((start - 6000) / model.wPrime) * 100, 6);
    // The replayed seconds feed the averages too.
    expect(session.average(30)).toBeCloseTo(350, 6);
  });

  it("reports what the file does not hold, and holds the reserve over it", () => {
    const session = restored();
    const start = session.balanceJ;
    // 30 s recorded, 20 s missing in the middle, 10 s recorded; the file stops 40 s before now.
    const samples = [...seconds(1, 30, 350), ...seconds(51, 60, 350)];
    const nowMs = savedAtMs + 100_000;
    const report = fillGap(session, savedAtMs, samples, nowMs, toT);
    expect(report.filledS).toBe(39);
    expect(report.missingS).toBe(61);
    expect(report.lastSampleMs).toBe(savedAtMs + 60_000);
    expect(session.balanceJ).toBeCloseTo(start - 100 * 39, 6);
    expect(session.summary().gapS).toBe(21);
  });

  it("leaves out samples before the save, after now, and implausible values", () => {
    const session = restored();
    const start = session.balanceJ;
    const nowMs = savedAtMs + 10_000;
    const samples = [
      { atMs: savedAtMs - 5000, power: 900 },
      ...seconds(1, 10, 250),
      { atMs: savedAtMs + 5500, power: 5000 },
      { atMs: savedAtMs + 20_000, power: 900 },
    ];
    const report = fillGap(session, savedAtMs, samples, nowMs, toT);
    // At CP the reserve recovers a little and never drains.
    expect(session.balanceJ).toBeGreaterThanOrEqual(start);
    expect(report.filledS).toBe(10);
    expect(report.missingS).toBe(0);
  });

  it("ends with the same reserve whether 2 minutes at -2 W are ridden live or replayed from the file", () => {
    const samples = seconds(1, 120, -2);
    const live = restored();
    const start = live.balanceJ;
    for (const s of samples) live.addPower(s.power, toT(s.atMs));

    const resumed = restored();
    const report = fillGap(resumed, savedAtMs, samples, savedAtMs + 120_000, toT);

    expect(live.balanceJ).toBeGreaterThan(start);
    expect(resumed.balanceJ).toBe(live.balanceJ);
    expect(resumed.summary()).toEqual(live.summary());
    expect(report).toMatchObject({ filledS: 120, missingS: 0 });
  });

  it("reads slightly negative recorded power as 0 W, in order and within the time window", () => {
    const at = (s: number, power: number): TimedPower => ({ atMs: savedAtMs + s * 1000, power });
    const samples = [at(7, 2500), at(3, -50), at(2, -2), at(4, -51), at(5, 2501), at(6, NaN), at(0, 200), at(8, 200)];
    expect(recordedPower(samples, savedAtMs, savedAtMs + 7000)).toEqual([at(2, 0), at(3, 0), at(7, 2500)]);
  });

  it("changes nothing when there is no recorded power", () => {
    const session = restored();
    const start = session.balanceJ;
    const report = fillGap(session, savedAtMs, [], savedAtMs + 300_000, toT);
    expect(session.balanceJ).toBe(start);
    expect(report).toEqual({ fromMs: savedAtMs, toMs: savedAtMs + 300_000, filledS: 0, missingS: 300 });
  });
});

describe("alert memory across a restart", () => {
  const input = (nowS: number, balanceJ: number): AlertInput => ({
    nowS,
    mode: "ride",
    language: "en",
    model,
    balanceJ,
    live: { powerW: 300, avg30sW: 300, balancePercent: (balanceJ / model.wPrime) * 100 },
  });

  it("does not say a reserve level again after a restart, but says a new one", () => {
    const before = new AlertMonitor([reserveLowRule()]);
    expect(before.tick(input(0, 9000), { busy: false })?.rule).toBe("reserve-below-50");
    const saved = JSON.parse(JSON.stringify(before.snapshot()));

    const after = new AlertMonitor([reserveLowRule()]);
    after.restore(saved);
    // Ten minutes later: past the cooldown, still under 50 %: nothing new to say.
    expect(after.tick(input(600, 9000), { busy: false })).toBeUndefined();
    expect(after.tick(input(1200, 4000), { busy: false })?.rule).toBe("reserve-below-25");

    // Without the memory, the same level would be said again.
    expect(new AlertMonitor([reserveLowRule()]).tick(input(600, 9000), { busy: false })?.rule).toBe("reserve-below-50");
  });

  it("keeps the global cap and the cooldowns", () => {
    const before = new AlertMonitor([reserveLowRule()]);
    before.tick(input(0, 9000), { busy: false });
    const after = new AlertMonitor([reserveLowRule()]);
    after.restore(before.snapshot());
    // 30 s after the last alert, a lower level is not urgent enough to break the 90 s cap.
    expect(after.tick(input(30, 4000), { busy: false })).toBeUndefined();
  });

  it("remembers the milestones passed, and ignores a damaged memory", () => {
    const race = (nowS: number, remainingM: number): AlertInput => ({
      ...input(nowS, 15_000),
      mode: "race",
      progress: { remainingM, speedKmh: 40 },
    });
    const before = new AlertMonitor([milestoneRule()]);
    before.tick(race(0, 6000), { busy: false });
    expect(before.tick(race(100, 4900), { busy: false })?.rule).toBe("to-go-5km");
    const after = new AlertMonitor([milestoneRule()]);
    after.restore(before.snapshot());
    expect(after.tick(race(400, 4800), { busy: false })).toBeUndefined();
    expect(after.tick(race(500, 1950), { busy: false })?.rule).toBe("to-go-2km");

    const damaged = new AlertMonitor([milestoneRule()]);
    damaged.restore({ heard: { "to-go-5km": Number.NaN }, rules: { milestone: "nonsense" } });
    expect(damaged.snapshot()).toEqual({ heard: {}, rules: { milestone: { seen: false, passed: [] } } });
  });
});

describe("learned finish across a restart", () => {
  const route: RouteKey = { name: "Loop", routeM: 10_000, leadinM: 500 };
  const estimate: FinishEstimate = { finishM: 9_500, nominalM: 10_500, basis: "learned", completions: 0 };

  it("keeps the correction applied and does not jump on the first update", () => {
    const line = new FinishLine();
    let state = line.update(route, estimate, 20_500, 0);
    for (let ms = 1000; ms <= 10_000; ms += 1000) state = line.update(route, estimate, 20_500, ms);
    // Moving towards the learned finish (1 km earlier) at 25 m/s: not there yet.
    expect(state.correctionM).toBe(-250);
    const saved = JSON.parse(JSON.stringify(line.snapshot()));
    const again = new FinishLine();
    again.restore(saved);
    expect(again.update(route, estimate, 20_500, 3_600_000).correctionM).toBe(-250);
    expect(again.update(route, estimate, 20_500, 3_601_000).correctionM).toBe(-275);
  });
});

describe("a race read on the game's screen across a restart", () => {
  const NOW = Date.UTC(2026, 11, 7, 18, 0, 0);
  let onScreen: (r: ScreenReading) => void;
  let onGame: (m: { progress: GameProgress }) => void;
  const screen = (distanceM: number) => onScreen({ game: "mywhoosh", atMs: Date.now(), distanceM, distanceDecimals: 1, speedKmh: 36, trendSpeedKmh: 36 });

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    const none = () => () => undefined;
    vi.stubGlobal("window", {
      coach: {
        autosaveRace: async () => undefined,
        onCoachDelta: none,
        onGameProgress: (cb: typeof onGame) => ((onGame = cb), () => undefined),
        onScreenReading: (cb: typeof onScreen) => ((onScreen = cb), () => undefined),
        onScreenStatus: none,
        screenStatus: async () => ({ state: "idle" }),
        onRivals: none,
        onCourse: none,
        getLiveGame: async () => ({}),
      },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /** A race of 40 km, 10 km into it, 34.8 km on the game's screen: Borduro is closed for `closedS` and opened again. */
  function resumed(closedS: number): RaceEngine {
    const race = (resume?: ConstructorParameters<typeof RaceEngine>[9]) => {
      const engine = new RaceEngine(model, 40_000, { kind: "sensors" }, () => undefined, undefined, undefined, undefined, "race", false, resume);
      engine.start();
      return engine;
    };
    const before = race();
    screen(24_800);
    screen(34_800);
    expect(before.progress()?.remainingM).toBeCloseTo(30_000);
    const state = JSON.parse(JSON.stringify(before.inProgress())) as RaceInProgress;
    before.stop();
    vi.advanceTimersByTime(closedS * 1000);
    return race({ state, gap: { unavailable: "no-game-file" } });
  }

  it("goes on from the distance on screen, with a Zwift ride left open and stopped", () => {
    const engine = resumed(60);
    onGame({ progress: { distanceM: 3000, speedKmh: 0, trendSpeedKmh: 0, lastSampleMs: Date.now(), rideStartMs: NOW - 3_600_000 } });
    screen(35_400);
    expect(engine.progress()?.remainingM).toBeCloseTo(29_400);
    engine.stop();
  });

  it("counts from zero when the game was closed too and its distance started again", () => {
    const engine = resumed(300);
    screen(200);
    expect(engine.progress()?.remainingM).toBeCloseTo(39_800);
    engine.stop();
  });
});
