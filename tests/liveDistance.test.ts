import { describe, expect, it } from "vitest";
import type { GameProgress } from "../src/race/gameProgress";
import { LiveDistance, MAX_DEAD_RECKONING_S } from "../src/race/liveDistance";
import type { PositionPoint } from "../src/race/zwiftOdometer";

const at = (m: number, s: number) => new Date(2026, 11, 6, 10, m, s).getTime();
/** Position in centimeters, moving along x. */
const p = (atMs: number, xM: number): PositionPoint => ({ atMs, x: xM * 100, y: 0, z: 0 });
const fit = (atMs: number, distanceM: number, extra: Partial<GameProgress> = {}): GameProgress => ({
  distanceM,
  speedKmh: 36,
  trendSpeedKmh: 36,
  lastSampleMs: atMs,
  rideStartMs: at(0, 0),
  ...extra,
});

/** Positions every 8 s at a constant speed (m/s), from `fromMs` to `toMs`. */
function ride(live: LiveDistance, fromMs: number, toMs: number, speedMs: number, startM = 0) {
  for (let t = fromMs; t <= toMs; t += 8000) live.onPosition(p(t, startM + ((t - fromMs) / 1000) * speedMs));
}

describe("LiveDistance", () => {
  it("adds the path covered since the last file write", () => {
    const live = new LiveDistance();
    ride(live, at(0, 0), at(1, 36), 10); // 10 m/s
    live.onFit(fit(at(0, 40), 5000, { lastPowerW: 200 }));
    const e = live.estimate(at(1, 36));
    expect(e?.distanceM).toBeCloseTo(5000 + 560);
    expect(e?.speedKmh).toBeCloseTo(36);
    expect(e?.rideStartMs).toBe(at(0, 0));
    expect(e?.estimated).toBe(false);
    // The file's power is as old as the file: it is carried with the time of its record, not the estimate's.
    expect(e?.lastPowerW).toBe(200);
    expect(e?.fileSampleMs).toBe(at(0, 40));
  });

  it("extrapolates between two positions at the current speed", () => {
    const live = new LiveDistance();
    ride(live, at(0, 0), at(1, 36), 10);
    live.onFit(fit(at(0, 40), 5000));
    expect(live.estimate(at(1, 41))?.distanceM).toBeCloseTo(5000 + 560 + 50);
  });

  it("learns the bend correction from two file writes", () => {
    const live = new LiveDistance();
    // The chords measure 10 m/s, but the file says the rider covered 5% more.
    ride(live, at(0, 0), at(10, 0), 10);
    live.onFit(fit(at(0, 0), 0));
    live.onFit(fit(at(5, 0), 3150));
    expect(live.bendScale).toBeCloseTo(1.05);
    const e = live.estimate(at(10, 0));
    expect(e?.distanceM).toBeCloseTo(3150 + 1.05 * 3000);
    expect(e?.speedKmh).toBeCloseTo(1.05 * 36);
  });

  it("waits for the positions covering a write before learning from it", () => {
    const live = new LiveDistance();
    ride(live, at(0, 0), at(4, 56), 10);
    live.onFit(fit(at(0, 0), 0));
    live.onFit(fit(at(5, 0), 3150)); // written before the next position line
    expect(live.bendScale).toBe(1);
    live.onPosition(p(at(5, 4), 3040));
    expect(live.bendScale).toBeCloseTo(1.05);
  });

  it("keeps the distance moving when Zwift stops logging positions", () => {
    const live = new LiveDistance();
    ride(live, at(0, 0), at(5, 0), 10);
    live.onFit(fit(at(5, 0), 3000));
    const e = live.estimate(at(7, 0)); // two minutes without a position line
    expect(e?.estimated).toBe(true);
    expect(e?.distanceM).toBeCloseTo(3000 + 1200);
    expect(live.estimate(at(5, MAX_DEAD_RECKONING_S + 1))).toBeUndefined();
  });

  it("ignores an impossible jump (spawning into the game world)", () => {
    const live = new LiveDistance();
    live.onPosition(p(at(0, 0), 0));
    live.onPosition(p(at(0, 10), 4000));
    live.onPosition(p(at(0, 18), 4060));
    live.onFit(fit(at(0, 0), 0));
    expect(live.estimate(at(0, 18))?.distanceM).toBeCloseTo(60);
  });

  it("measures speed over the last segment when positions are sparse", () => {
    const live = new LiveDistance();
    live.onPosition(p(at(0, 0), 0));
    live.onPosition(p(at(0, 40), 400)); // a single 40 s segment
    live.onFit(fit(at(0, 0), 0));
    expect(live.estimate(at(0, 40))?.speedKmh).toBeCloseTo(36);
  });

  it("falls back to the file alone when the log does not cover it", () => {
    const live = new LiveDistance();
    live.onFit(fit(at(0, 0), 2000));
    expect(live.estimate(at(0, 10))?.distanceM).toBeCloseTo(2000 + 100);
  });
});
