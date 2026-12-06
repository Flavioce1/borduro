import { describe, expect, it } from "vitest";
import {
  calibrationPoints,
  DEFAULT_RIDE_PARAMS,
  evaluateModel,
  fitResistance,
  G,
  resistanceN,
  steadySpeedMs,
  VirtualRide,
  type RideParams,
} from "../src/game/virtualSpeed";
import type { Sample } from "../src/types";
import { GAME_PHYSICS, syntheticRide } from "./fixtures/syntheticRide";

const rider: RideParams = { ...DEFAULT_RIDE_PARAMS, riderKg: 75 };

describe("physics", () => {
  it("balances power and resistance at the steady speed", () => {
    for (const [power, grade] of [[250, 0], [300, 8], [150, -2], [400, 3]] as const) {
      const v = steadySpeedMs(power, grade, rider);
      expect(resistanceN(v, grade, rider) * v).toBeCloseTo(power * rider.drivetrainEfficiency, 3);
    }
  });

  it("matches a hand calculation on the flat", () => {
    // 83 kg, Crr 0.004, CdA 0.32, ρ 1.225: at 10.24 m/s rolling takes 33.4 W and air 210.6 W, i.e. 244 W at
    // the wheel, 250 W at the pedals with 97.6 % efficiency.
    const v = steadySpeedMs(250, 0, rider);
    expect(83 * G * 0.004 * v + 0.5 * 1.225 * 0.32 * v ** 3).toBeCloseTo(244, 0);
    expect(v * 3.6).toBeCloseTo(36.9, 1);
  });

  it("climbs slowly and coasts downhill without pedaling", () => {
    expect(steadySpeedMs(300, 10, rider) * 3.6).toBeGreaterThan(11);
    expect(steadySpeedMs(300, 10, rider) * 3.6).toBeLessThan(14);
    expect(steadySpeedMs(0, 0, rider)).toBe(0);
    expect(steadySpeedMs(0, -5, rider) * 3.6).toBeGreaterThan(40);
  });

  it("integrates to the steady speed and the matching distance", () => {
    const ride = new VirtualRide(rider);
    for (let t = 0; t < 600; t++) ride.step(250, 0, 1);
    const v = steadySpeedMs(250, 0, rider);
    expect(ride.speedMs).toBeCloseTo(v, 3);
    // The acceleration phase costs well under a minute of riding at that speed.
    expect(ride.distanceM).toBeLessThan(600 * v);
    expect(ride.distanceM).toBeGreaterThan(560 * v);
  });

  it("stops on a wall it cannot climb and never rolls backwards", () => {
    const ride = new VirtualRide(rider);
    ride.speedMs = 5;
    for (let t = 0; t < 60; t++) ride.step(0, 15, 1);
    expect(ride.speedMs).toBe(0);
    expect(ride.distanceM).toBeGreaterThan(0);
  });

  it("starts rolling from a standstill on a descent", () => {
    const ride = new VirtualRide(rider);
    for (let t = 0; t < 30; t++) ride.step(0, -6, 1);
    expect(ride.speedMs).toBeGreaterThan(5);
  });

  it("ignores a zero or negative time step", () => {
    const ride = new VirtualRide(rider);
    ride.step(300, 0, 0);
    ride.step(300, 0, -1);
    expect(ride.distanceM).toBe(0);
  });
});

describe("calibrationPoints", () => {
  it("derives the grade from the altitude and keeps it while stopped", () => {
    const samples: Sample[] = [];
    for (let t = 0; t <= 20; t++) samples.push({ t, power: 200, speedKmh: 18, distanceM: t * 5, altitudeM: t * 0.25 });
    for (let t = 21; t <= 25; t++) samples.push({ t, power: 0, speedKmh: 0, distanceM: 100, altitudeM: 5 });
    const points = calibrationPoints(samples);
    expect(points[10]?.gradePercent).toBeCloseTo(5);
    expect(points[24]?.gradePercent).toBeCloseTo(points[20]?.gradePercent ?? NaN);
    expect(points[3]).toEqual({ t: 3, powerW: 200, speedMs: 5, distanceM: 15, gradePercent: expect.closeTo(5, 5) });
  });

  it("skips samples without altitude", () => {
    expect(calibrationPoints([{ t: 0, power: 200, speedKmh: 30, distanceM: 0 }])).toEqual([]);
  });
});

describe("fitResistance (calibration hook)", () => {
  const base: RideParams = { ...DEFAULT_RIDE_PARAMS, riderKg: GAME_PHYSICS.riderKg };

  it("recovers the game's drag and rolling resistance on a solo ride", () => {
    const fit = fitResistance(calibrationPoints(syntheticRide({ draft: false })), {
      ...base,
      bikeKg: GAME_PHYSICS.bikeKg,
      drivetrainEfficiency: GAME_PHYSICS.drivetrainEfficiency,
    });
    expect(fit?.cdaOnly).toBe(false);
    expect(fit?.cda).toBeCloseTo(GAME_PHYSICS.cda, 2);
    expect(fit?.crr).toBeCloseTo(GAME_PHYSICS.crr, 3);
  });

  it("refuses to fit on too little riding", () => {
    expect(fitResistance(calibrationPoints(syntheticRide({ seconds: 60 })), base)).toBeUndefined();
  });

  it("falls back to CdA alone when steady flat riding cannot separate the two", () => {
    const points = Array.from({ length: 600 }, (_, t) => ({ t, powerW: 250, speedMs: 10, distanceM: t * 10, gradePercent: 0 }));
    const fit = fitResistance(points, base);
    expect(fit?.cdaOnly).toBe(true);
    expect(fit?.crr).toBe(base.crr);
    // The fitted CdA reproduces the steady speed exactly.
    expect(steadySpeedMs(250, 0, { ...base, cda: fit?.cda ?? NaN })).toBeCloseTo(10, 3);
  });

  it("rejects an implausible fit", () => {
    // 50 W at 15 m/s on the flat: no bike is that slippery.
    const points = Array.from({ length: 600 }, (_, t) => ({ t, powerW: 50, speedMs: 15, distanceM: t * 15, gradePercent: 0 }));
    expect(fitResistance(points, base)).toBeUndefined();
  });
});

/**
 * Benchmark on a synthetic Zwift-like ride (hidden game physics, draft in groups): the figures below
 * are what scripts/virtual-speed-benchmark.ts --synthetic prints, pinned so a change to the model shows.
 */
describe("model error on a synthetic Zwift-like ride", () => {
  const base: RideParams = { ...DEFAULT_RIDE_PARAMS, riderKg: GAME_PHYSICS.riderKg };
  const points = calibrationPoints(syntheticRide());
  const half = Math.floor(points.length / 2);

  it("is within 8 % of the distance with the defaults", () => {
    const e = evaluateModel(points, base);
    expect(Math.abs(e?.distanceError ?? NaN)).toBeLessThan(0.08);
    expect(e?.speedMaeKmh).toBeLessThan(2.5);
  });

  it("is within 1 % once calibrated on the first half", () => {
    const fit = fitResistance(points.slice(0, half), base);
    const e = evaluateModel(points.slice(half), { ...base, cda: fit?.cda ?? NaN, crr: fit?.crr ?? NaN });
    expect(Math.abs(e?.distanceError ?? NaN)).toBeLessThan(0.01);
    expect(e?.speedMaeKmh).toBeLessThan(1.5);
  });

  it("is far off on a hilly course without the grade", () => {
    const e = evaluateModel(points.map((p) => ({ ...p, gradePercent: 0 })), base);
    expect(Math.abs(e?.distanceError ?? NaN)).toBeGreaterThan(0.15);
  });
});
