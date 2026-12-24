import { describe, expect, it } from "vitest";
import { SensorsOnlyAdapter } from "../src/game/sensorsOnly";
import { DEFAULT_RIDE_PARAMS, steadySpeedMs, VirtualRide } from "../src/game/virtualSpeed";
import { forSeeds } from "./fixtures/random";

describe("the estimated ride", () => {
  it("never goes back nor away from a speed a bike can have, and settles at the steady speed", async () => {
    await forSeeds(150, (random) => {
      const params = { ...DEFAULT_RIDE_PARAMS, riderKg: random.int(40, 130) };
      const ride = new VirtualRide(params);
      for (let i = 0; i < 60; i++) {
        const before = ride.distanceM;
        const seconds = random.pick([0, 0.01, 0.25, 1, 1.3, 3]);
        ride.step(random.int(0, 2000), random.next() * 80 - 40, seconds);
        expect(ride.speedMs).toBeGreaterThanOrEqual(0);
        expect(ride.speedMs).toBeLessThan(75);
        expect(ride.distanceM).toBeGreaterThanOrEqual(before);
        expect(ride.distanceM - before).toBeLessThanOrEqual(75 * seconds);
      }
      const power = random.int(100, 400);
      const grade = random.next() * 14 - 4;
      ride.step(power, grade, 600);
      const steady = steadySpeedMs(power, grade, params);
      if (steady < 40) expect(ride.speedMs).toBeCloseTo(steady, 1);
    });
  });

  it("counts every second once: ridden, or left out because the power sensor was silent", async () => {
    await forSeeds(150, (random) => {
      const adapter = new SensorsOnlyAdapter({ riderKg: 75 });
      let atMs = 1_790_000_000_000;
      const startMs = atMs;
      let lastMs = atMs;
      let distanceM = 0;
      adapter.onPower(200, atMs);
      for (let i = 0; i < 120; i++) {
        atMs += random.pick([0, 250, 1000, 1000, 1000, 4000, 20_000]);
        if (random.chance(0.05)) adapter.onTrainerStatus({ opCode: 1, kind: "reset" }, atMs);
        if (random.chance(0.1)) {
          const simulation = { gradePercent: random.next() * 100 - 50, windSpeedMs: 0, crr: 0.004, cw: 0.51 };
          adapter.onTrainerStatus({ opCode: 18, kind: "indoor-bike-simulation", simulation }, atMs);
        }
        const watts = random.chance(0.1) ? random.oddNumber() : random.int(0, 900);
        adapter.onPower(watts, atMs);
        const state = adapter.live(atMs).progress;
        if (!state) throw new Error("no progress");
        lastMs = state.atMs;
        expect(state.value.distanceM).toBeGreaterThanOrEqual(distanceM);
        expect(state.value.distanceM).toBeLessThan(Infinity);
        distanceM = state.value.distanceM;
      }
      const { trainerGradeS, flatGradeS, gapS } = adapter.detail();
      expect(trainerGradeS + flatGradeS + gapS).toBeCloseTo((lastMs - startMs) / 1000, 6);
    });
  });
});
