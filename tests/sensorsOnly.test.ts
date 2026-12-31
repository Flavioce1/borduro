import { describe, expect, it } from "vitest";
import { bestQuality } from "../src/game/adapter";
import { SENSORS_ONLY_CAPABILITIES, SensorsOnlyAdapter } from "../src/game/sensorsOnly";
import { DEFAULT_RIDE_PARAMS, steadySpeedMs } from "../src/game/virtualSpeed";
import type { FitnessMachineStatus } from "../src/sensors/fitnessMachineStatus";
import { NEGATIVE_POWER_TOLERANCE_W } from "../src/sensors/liveReadings";
import { GRADE_STALE_MS } from "../src/sensors/trainerGrade";

const grade = (gradePercent: number): FitnessMachineStatus => ({
  opCode: 0x12,
  kind: "indoor-bike-simulation",
  simulation: { windSpeedMs: 0, gradePercent, crr: 0.004, cw: 0.51 },
});

/** Feeds one power reading per second from `fromS` to `toS` (inclusive). */
function ride(adapter: SensorsOnlyAdapter, watts: number, fromS: number, toS: number) {
  for (let s = fromS; s <= toS; s++) adapter.onPower(watts, s * 1000);
}

describe("SensorsOnlyAdapter", () => {
  it("estimates nothing without the rider's weight", () => {
    const adapter = new SensorsOnlyAdapter();
    ride(adapter, 250, 0, 60);
    expect(adapter.live(60_000)).toEqual({});
    expect(adapter.detail().missing).toBe("weight");
  });

  it("estimates speed and distance from power on a flat road when the trainer reports no grade", () => {
    const adapter = new SensorsOnlyAdapter({ riderKg: 75 });
    expect(adapter.detail().missing).toBe("power");
    ride(adapter, 250, 0, 600);
    const { progress } = adapter.live(600_000);
    const steady = steadySpeedMs(250, 0, { ...DEFAULT_RIDE_PARAMS, riderKg: 75 });
    expect(progress?.quality).toBe("estimated");
    expect(progress?.atMs).toBe(600_000);
    expect(progress?.value.speedKmh).toBeCloseTo(steady * 3.6, 1);
    expect(progress?.value.distanceM).toBeGreaterThan(560 * steady);
    expect(adapter.detail()).toMatchObject({ gradeSource: "flat", flatGradeS: 600, trainerGradeS: 0 });
    expect(adapter.live(600_000).gradePercent).toBeUndefined();
  });

  it("rides on the trainer's grade while it is fresh, then back on a flat road", () => {
    const adapter = new SensorsOnlyAdapter({ riderKg: 75 });
    adapter.onTrainerStatus(grade(6), 0);
    ride(adapter, 250, 0, 20);
    expect(adapter.detail().gradeSource).toBe("trainer");
    expect(adapter.live(20_000).gradePercent).toEqual({ value: 6, quality: "estimated", atMs: 0 });
    expect(adapter.live(20_000).progress?.value.speedKmh).toBeLessThan(20);
    ride(adapter, 250, 21, 60);
    // The grade goes stale once older than GRADE_STALE_MS (the second starting at 30 s still uses it):
    // the last seconds were ridden on an assumed flat road.
    expect(adapter.live(60_000).gradePercent).toBeUndefined();
    expect(adapter.detail()).toMatchObject({ gradeSource: "flat", trainerGradeS: GRADE_STALE_MS / 1000 + 1, flatGradeS: 29 });
  });

  it("does not move the distance across a sensor drop-out", () => {
    const adapter = new SensorsOnlyAdapter({ riderKg: 75 });
    ride(adapter, 250, 0, 120);
    const before = adapter.live(120_000).progress?.value.distanceM ?? NaN;
    adapter.onPower(250, 180_000); // one minute without power
    expect(adapter.live(180_000).progress?.value.distanceM).toBe(before);
    expect(adapter.detail().gapS).toBe(60);
  });

  it("counts slightly negative power as 0 W, and leaves out anything lower", () => {
    const coast = (watts: number) => {
      const adapter = new SensorsOnlyAdapter({ riderKg: 75 });
      ride(adapter, 250, 0, 60);
      ride(adapter, watts, 61, 70);
      return { live: adapter.live(70_000), detail: adapter.detail() };
    };
    expect(coast(-2)).toEqual(coast(0));
    expect(coast(NEGATIVE_POWER_TOLERANCE_W)).toEqual(coast(0));
    expect(coast(-2).detail).toMatchObject({ flatGradeS: 70, gapS: 0 });
    expect(coast(NEGATIVE_POWER_TOLERANCE_W - 1).live.progress?.atMs).toBe(60_000);
  });

  it("leaves out implausible and out-of-order readings", () => {
    const adapter = new SensorsOnlyAdapter({ riderKg: 75 });
    ride(adapter, 250, 0, 10);
    const before = adapter.live(10_000).progress?.value.distanceM;
    adapter.onPower(9000, 11_000);
    adapter.onPower(Number.NaN, 11_000);
    adapter.onPower(250, 5_000);
    expect(adapter.live(11_000).progress?.value.distanceM).toBe(before);
  });

  it("uses the calibrated coefficients when given", () => {
    const slippery = new SensorsOnlyAdapter({ riderKg: 75, params: { cda: 0.22 } });
    const upright = new SensorsOnlyAdapter({ riderKg: 75 });
    ride(slippery, 250, 0, 300);
    ride(upright, 250, 0, 300);
    expect(slippery.params?.cda).toBe(0.22);
    expect(slippery.live(300_000).progress?.value.distanceM).toBeGreaterThan(upright.live(300_000).progress?.value.distanceM ?? Infinity);
  });

  it("starts from zero again on reset", () => {
    const adapter = new SensorsOnlyAdapter({ riderKg: 75 });
    ride(adapter, 250, 0, 60);
    adapter.reset();
    expect(adapter.live(60_000)).toEqual({});
    ride(adapter, 250, 61, 62);
    expect(adapter.live(62_000).progress?.value.distanceM).toBeLessThan(10);
  });

  it("describes what a sensors-only ride offers", () => {
    expect(bestQuality(SENSORS_ONLY_CAPABILITIES.progress)).toBe("estimated");
    expect(SENSORS_ONLY_CAPABILITIES.grade[0]?.untested).toBe(true);
    for (const name of ["courseProfile", "event", "ridersNearby", "rideHistory"] as const) {
      expect(bestQuality(SENSORS_ONLY_CAPABILITIES[name])).toBe("none");
    }
  });
});
