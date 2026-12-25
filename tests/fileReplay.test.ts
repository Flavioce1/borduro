import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RaceEngine } from "../app/renderer/src/race/engine";
import * as sensors from "../app/renderer/src/race/liveSensors";
import type { GameProgressMessage } from "../app/shared/api";
import type { CoachRequest } from "../src/coach/request";
import { ZwiftAdapter } from "../src/game/zwift";
import { RaceSession } from "../src/live/session";
import { progressFromSamples } from "../src/race/gameProgress";

const start = Date.UTC(2026, 11, 21);
const model = { cp: 250, wPrime: 20_000 };
const ride = Array.from({ length: 121 }, (_, t) => ({
  t, distanceM: 10 * t, power: t % 6 ? 330 : 120, hr: 140 + t % 10, cadence: 90,
}));
let engine: RaceEngine;
let zwift: ZwiftAdapter<GameProgressMessage>;
let ble: Parameters<typeof sensors.onValue>[0];
let send: (m: GameProgressMessage) => void;
let phrase: (request: CoachRequest) => Promise<{ text?: string; error?: string; ms: number }>;

beforeEach(() => {
  phrase = async () => ({ error: "offline", ms: 1 });
  vi.useFakeTimers();
  vi.setSystemTime(start);
  const subscribe = () => () => {};
  vi.stubGlobal("window", { coach: {
    onCoachDelta: subscribe, onCourse: subscribe, onRivals: subscribe,
    onGameProgress: (cb: typeof send) => { send = cb; return () => {}; },
    onScreenReading: () => () => undefined,
    onScreenStatus: () => () => undefined,
    screenStatus: async () => ({ state: "idle" }),
    getLiveGame: async () => ({}), autosaveRace: async () => {}, phrase: (request: CoachRequest) => phrase(request),
  } });
  vi.spyOn(sensors, "onValue").mockImplementation(cb => {
    ble = cb;
    return () => {};
  });
  zwift = new ZwiftAdapter();
  engine = new RaceEngine(model, 20_000, { kind: "sensors" }, () => {}, undefined, undefined, undefined, "race", true);
  engine.start();
});

afterEach(() => {
  engine.stop();
  for (const key of ["power", "hr", "cadence"] as const) sensors.liveReadings.clear(key);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function write(end: number, after = -1) {
  const progress = progressFromSamples(start, ride.slice(0, end + 1), start + after * 1000);
  const update = zwift.onFile({ progress, fileMtimeMs: Date.now(), writeIntervalS: 40 }, Date.now());
  if (update) send(update);
}

it("matches live power and heart rate across two delayed writes including an overlapping read", () => {
  const live = new RaceSession(model);
  write(0);
  for (const s of ride.slice(0, 81)) {
    live.addPower(s.power, s.t);
    live.addHr(s.hr, s.t);
    if (!s.t) continue;
    vi.advanceTimersByTime(1000);
    if (s.t % 40) {
      send(zwift.tick(Date.now())!);
      continue;
    }
    write(s.t, s.t - 41);
    expect(engine.session.balanceJ).toBeCloseTo(live.balanceJ, 6);
    expect(engine.session.summary().gapS).toBe(0);
    expect(engine.session.average(30)).toBeCloseTo(live.average(30)!);
    expect(engine.session.averageHr(30)).toBeCloseTo(live.averageHr(30)!);
  }
});

it("ages readings without spending reserve or announcing an outage between writes", () => {
  write(0);
  vi.advanceTimersByTime(1000);
  write(1);
  const balance = engine.session.balanceJ;
  vi.advanceTimersByTime(38_000);
  send(zwift.tick(Date.now())!);
  expect(engine.session.balanceJ).toBe(balance);
  expect(engine.session.summary().durationS).toBe(1);
  for (const reading of Object.values(engine.readings.snapshot(Date.now()))) {
    expect(reading).toMatchObject({ status: "stale", ageMs: 38_000, fileActive: true });
  }
  expect(engine.alerts.map(a => a.rule)).not.toContain("power-lost");
  vi.advanceTimersByTime(60_000);
  expect(engine.alerts.map(a => a.rule)).toContain("power-lost");
  vi.advanceTimersByTime(21_000);
  write(120, 1);
  vi.advanceTimersByTime(6000);
  expect(engine.alerts.map(a => a.rule)).toContain("power-back");
});

it("answers between two writes of the file, without a sensor, and says how old the power is", async () => {
  write(0);
  phrase = async () => ({ text: "Steady, hold on.", ms: 1 });
  let refused = 0;
  for (let t = 1; t <= 120; t++) {
    vi.advanceTimersByTime(1000);
    if (t % 40) send(zwift.tick(Date.now())!);
    else write(t, t - 41);
    if (t < 40) continue;
    const answer = await engine.ask("how am I doing?");
    if (answer.refused) refused++;
    const age = t % 40;
    // Up to 3 s, a record is as fresh as a sensor's.
    if (age > 3) expect(answer.text).toBe(`Steady, hold on. Power read ${age} s ago.`);
    else expect(answer.text).toBe("Steady, hold on.");
  }
  expect(refused).toBe(0);
  // The game stopped writing: past 90 s, power is lost for good.
  vi.advanceTimersByTime(91_000);
  expect((await engine.ask("how am I doing?")).refused).toBe(true);
});

it("counts the race to its last metre when the file is written after the finish, and not the cool-down", () => {
  engine.stop();
  engine = new RaceEngine(model, 1000, { kind: "sensors" }, () => {});
  engine.start();
  write(0);
  for (let t = 1; t <= 120; t++) {
    vi.advanceTimersByTime(1000);
    if (t % 40) send(zwift.tick(Date.now())!);
    else write(t, t - 41);
  }
  engine.stop();
  // The finish is at 100 s: 80 s were known then, and the file written at 120 s holds the rest.
  const { summary } = engine.journal();
  expect(Math.abs(summary.durationS - 100)).toBeLessThanOrEqual(2);
  expect(engine.session.summary().durationS).toBe(120);
});

it("clamps a slightly future record once, even when it arrives again after its timestamp", () => {
  write(0);
  vi.advanceTimersByTime(750);
  write(1);
  expect(engine.session.balanceJ).toBeCloseTo(model.wPrime - 80 * 0.75);
  expect(engine.readings.get("power", Date.now())).toMatchObject({ value: 330, ageMs: 0 });
  vi.advanceTimersByTime(1500);
  write(1);
  expect(engine.session.summary().durationS).toBeCloseTo(0.75);
});

it("keeps BLE power in charge and replays only the uncovered seconds after disconnect", () => {
  const live = new RaceSession(model);
  for (let t = 0; t <= 40; t++) {
    if (t) vi.advanceTimersByTime(1000);
    sensors.liveReadings.set("power", 260, Date.now());
    ble("power", 260, t);
    live.addPower(260, t);
  }
  write(40);
  expect(engine.readings.get("power", Date.now()).value).toBe(260);
  expect(engine.session.balanceJ).toBe(live.balanceJ);
  vi.advanceTimersByTime(40_000);
  write(80);
  for (const s of ride.slice(41, 81)) live.addPower(s.power, s.t);
  expect(engine.session.balanceJ).toBeCloseTo(live.balanceJ, 6);
  expect(engine.session.summary().gapS).toBe(0);
});
