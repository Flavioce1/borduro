import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RaceEngine } from "../app/renderer/src/race/engine";
import * as sensors from "../app/renderer/src/race/liveSensors";
import type { CourseMessage, GameProgressMessage, RaceInProgress, ResumeMessage } from "../app/shared/api";
import { ZwiftAdapter } from "../src/game/zwift";
import { isRaceTrace } from "../src/live/trace";
import { progressFromSamples } from "../src/race/gameProgress";
import type { FinishEstimate } from "../src/race/routeFinish";
import type { RivalsSnapshot } from "../src/rivals/types";
import { ScreenTracker, type ScreenReading } from "../src/screen/tracker";
import type { Sample } from "../src/types";
import { forSeeds, Random } from "./fixtures/random";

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

/** What goes wrong in a race, besides a power sensor that comes and goes. */
interface Trouble {
  zwift?: boolean;
  /** MyWhoosh, read on the screen with misread digits, silences, and a game closed and opened again. */
  screen?: boolean;
  sauce?: boolean;
  /** The computer's clock is set back or forward. */
  clock?: boolean;
  /** Borduro is closed and opened again. */
  restart?: boolean;
  /** The rider types the distance to go. */
  typed?: boolean;
}

function finite(value: unknown, path = "race"): void {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`${path} is ${value}`);
  } else if (value && typeof value === "object") for (const [key, v] of Object.entries(value)) finite(v, `${path}.${key}`);
}

/** Rides a race second by second with a made-up rider, sensor and game, and checks what the race window would show. */
function ride(random: Random, trouble: Trouble, seconds = 240): RaceInProgress {
  vi.useFakeTimers({ now: T0 + random.int(0, 999) });
  for (const key of ["power", "hr", "cadence"] as const) sensors.liveReadings.clear(key);
  const raceDistanceM = random.pick([2_000, 5_000, 20_000]);
  const mode = random.chance(0.85) ? "race" as const : "ride" as const;
  const source = { kind: "sensors" as const, ...(random.chance(0.2) && { fromRideStart: true }) };
  const alerts = random.chance(0.5);
  const start = (resume?: ResumeMessage) => {
    const engine = new RaceEngine(model, raceDistanceM, source, () => undefined, undefined, 70, undefined, mode, alerts, resume);
    engine.start();
    return engine;
  };

  // The ride in the game began before the race: just before, or long before.
  const warmUpS = random.pick([0, 0, 45, 400]);
  const rideStartMs = Math.floor(Date.now() / 1000) * 1000 - warmUpS * 1000;
  const samples: Sample[] = [];
  let distanceM = 0;
  let speed = 8;
  let power = 200;
  const rideOn = () => {
    if (random.chance(0.05)) power = random.pick([0, 120, 220, 260, 340, 900]);
    speed += Math.max(-0.5, Math.min(0.5, power / 25 - speed));
    distanceM += speed;
    samples.push({ t: samples.length, power, hr: 120 + Math.round(power / 8), cadence: power ? 90 : 0, distanceM, speedKmh: speed * 3.6 });
  };
  while (samples.length < warmUpS) rideOn();
  const raceFromM = warmUpS > 45 && !source.fromRideStart ? distanceM : 0;

  let zwift = new ZwiftAdapter<GameProgressMessage>();
  const writeFile = () => {
    const m = zwift.onFile({ progress: progressFromSamples(rideStartMs, samples), fileMtimeMs: Date.now(), writeIntervalS: 40 }, Date.now());
    if (m) send.game(m);
  };
  const route = { name: "Loop", routeM: raceDistanceM - 300, leadinM: 300 };
  const finish: FinishEstimate = { finishM: raceDistanceM, nominalM: raceDistanceM, basis: "nominal", completions: 0 };

  let screen = new ScreenTracker("mywhoosh");
  let screenFromM = -random.pick([0, 200, 700, 24_000]);
  let read = { atMs: -Infinity, distanceM: 0 };
  let readable = true;
  let reopened = false;

  const event = random.chance(0.7);
  let sauce = random.chance(0.7);
  let sauceMs = -Infinity;

  let sensor = random.chance(0.7);
  let restarts = 0;
  let engine = start();
  if (trouble.zwift && warmUpS >= 40) writeFile();
  let saved = engine.inProgress();
  let shown: { remainingM?: number; elapsedS: number } = { elapsedS: 0 };

  try {
    for (let s = 0; s < seconds; s++) {
      vi.advanceTimersByTime(1000);
      rideOn();
      /** Something new was learned this second: the distance to go may be corrected at once. */
      let told = false;
      if (trouble.clock && !trouble.restart && random.chance(0.01)) {
        vi.setSystemTime(Date.now() + 1000 * random.pick([-3600, -120, -8, 3, 40, 3600]));
        told = true;
      }

      if (random.chance(0.03)) sensor = !sensor;
      if (sensor && random.chance(0.97)) {
        const { startT } = engine.session;
        const before = engine.session.summary().durationS;
        sensors.liveReadings.set("power", power, Date.now());
        send.ble("power", power, performance.now() / 1000);
        send.ble("hr", 150, performance.now() / 1000);
        // Whatever the computer's clock says, what the sensor sends counts.
        if (startT !== undefined) expect(engine.session.summary().durationS).toBeGreaterThan(before);
      }

      if (random.chance(0.02)) sauce = !sauce;
      if (trouble.sauce && sauce) {
        told ||= Date.now() - sauceMs > 1500;
        sauceMs = Date.now();
        const remainingM = Math.max(0, raceDistanceM - (distanceM - raceFromM));
        send.rivals({ source: "sauce", nearby: [], updatedAtMs: sauceMs, self: { powerW: power, speedKmh: speed * 3.6, ...(event && { remainingM }) } });
      }
      // Sauce given up for the game's file: two sources never agree to the metre.
      told ||= Math.floor((Date.now() - sauceMs) / 1000) === 15;

      if (trouble.screen) {
        if (random.chance(0.03)) readable = !readable;
        if (Date.now() - read.atMs < 3000 && read.distanceM > 500 && random.chance(0.01)) {
          screen = new ScreenTracker("mywhoosh");
          screenFromM = distanceM;
          reopened = true;
        }
        const km = Math.floor((distanceM - screenFromM) / 100) / 10;
        // Two readings that agree are enough to begin with: a digit misread twice in a row there is believed for a few seconds.
        const misread = read.distanceM > 0 && !reopened && random.chance(0.05) ? random.pick([0.1, 10, 2]) : 1;
        const reading = readable && screen.add({
          distanceKm: { value: Math.round(km * misread * 10) / 10, decimals: 1 },
          speedKmh: { value: Math.round(speed * 3.6), decimals: 0 },
          powerW: { value: power, decimals: 0 },
        }, Date.now());
        if (reading) {
          send.screen(reading);
          if (reading.distanceM !== undefined) {
            told ||= Date.now() - read.atMs > 5000 || reading.distanceM < read.distanceM;
            if (reopened && reading.distanceM <= 500) expect(engine.progress()?.remainingM ?? 0).toBeLessThanOrEqual(raceDistanceM);
            reopened = false;
            read = { atMs: Date.now(), distanceM: reading.distanceM };
          }
        }
      }

      if (trouble.zwift && samples.length % 40 === 0) {
        writeFile();
        if (random.chance(0.3)) finish.finishM = raceDistanceM + random.int(-900, 900);
        send.course({ rideStartMs, route, finish: { ...finish } });
        told = true;
      } else if (trouble.zwift) {
        const m = zwift.tick(Date.now());
        if (m) send.game(m);
      }

      // Saved on the wall clock only: a second restart after the clock was set back would lose that time.
      if (trouble.restart && !(trouble.clock && restarts) && random.chance(0.01)) {
        restarts++;
        engine.stop();
        if (trouble.clock) vi.setSystemTime(Date.now() - 1000 * random.pick([0, 5, 90, 3600]));
        const records = samples.map((x) => ({ atMs: rideStartMs + x.t * 1000, power: x.power, hr: x.hr ?? 0 }));
        const gap = random.chance(0.5) ? { samples: records } : { unavailable: "no-game-file" as const };
        engine = start({ state: JSON.parse(JSON.stringify(saved)) as RaceInProgress, gap });
        zwift = new ZwiftAdapter();
        // Both closed: the distance the game had is no longer known.
        reopened = false;
        read = { atMs: -Infinity, distanceM: 0 };
        sauceMs = -Infinity;
        told = true;
      }

      if (trouble.typed && random.chance(0.01)) {
        const km = random.int(1, 200) / 10;
        engine.calibrateRemainingKm(km);
        if (mode === "race") expect(engine.progress()?.remainingM).toBeCloseTo(km * 1000, 0);
        reopened = false;
        told = true;
      }

      saved = engine.inProgress();
      finite(saved);
      const progress = engine.progress();
      const now = { remainingM: progress?.remainingM, elapsedS: engine.elapsedS() };
      finite([now, progress, engine.doneM()]);
      expect(Math.min(now.remainingM ?? 0, engine.doneM() ?? 0, progress?.speedKmh ?? 0, progress?.lagS ?? 0)).toBeGreaterThanOrEqual(0);
      // Joining a ride under way, the clock counts from its start once the game's file tells it.
      if (!(source.fromRideStart && told)) expect(now.elapsedS).toBeGreaterThanOrEqual(shown.elapsedS);
      if (shown.remainingM !== undefined && now.remainingM !== undefined && !told && !progress?.finished) {
        const movedM = shown.remainingM - now.remainingM;
        // The number on screen moves by 100 m at a time, and stands still for up to 9 s when it is no longer read.
        const step = trouble.screen ? 200 : 0;
        // The finish the game's log gives is reached at 25 m/s at most, on top of the rider's speed.
        expect(movedM).toBeGreaterThanOrEqual(-26 - step);
        expect(movedM).toBeLessThanOrEqual(65 + step);
      }
      const { balanceJ, ridingS, gapS, durationS } = saved.resume.session;
      expect(balanceJ).toBeLessThanOrEqual(model.wPrime);
      expect(ridingS + gapS).toBeCloseTo(durationS, 3);
      if (saved.journal.trace) expect(isRaceTrace(saved.journal.trace)).toBe(true);
      shown = now;
    }
  } finally {
    engine.stop();
  }
  return saved;
}

describe("a race, whatever goes wrong", () => {
  const troubles: Trouble[] = [
    {},
    { zwift: true },
    { zwift: true, restart: true, typed: true },
    { zwift: true, clock: true },
    { zwift: true, clock: true, restart: true, typed: true },
    { zwift: true, sauce: true, restart: true, typed: true },
    { screen: true, restart: true, typed: true },
  ];
  it.each(troubles)("never shows a number that jumps, goes back or is not one: %j", async (trouble) => {
    await forSeeds(10, (random) => void ride(random, trouble));
  });

  it("is the same race every time from the same events", async () => {
    await forSeeds(5, (random) => {
      const trouble = { zwift: true, sauce: true, restart: true, typed: true };
      expect(ride(random, trouble)).toEqual(ride(new Random(random.seed), trouble));
    });
  });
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
