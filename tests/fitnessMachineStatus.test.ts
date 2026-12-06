import { describe, expect, it } from "vitest";
import { parseFitnessMachineStatus } from "../src/sensors/fitnessMachineStatus";
import { GRADE_STALE_MS, TrainerStatusLog } from "../src/sensors/trainerGrade";

/**
 * Frames built from the byte layouts of the Fitness Machine Service v1.0.1 specification:
 * Table 4.26 (op codes and parameters), Table 4.20 (simulation parameters), Tables 4.16 and 4.27.
 * Multi-byte fields are little-endian (LSO first).
 */
const frame = (...bytes: number[]) => new DataView(new Uint8Array(bytes).buffer);
const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const s16 = (n: number) => u16(n < 0 ? n + 0x10000 : n);

describe("parseFitnessMachineStatus", () => {
  it("reads Indoor Bike Simulation Parameters Changed (0x12): wind, grade, Crr, Cw", () => {
    // wind -1.5 m/s (SINT16 0.001), grade 4.25 % (SINT16 0.01), Crr 0.0040 (UINT8 0.0001), Cw 0.51 (UINT8 0.01)
    const status = parseFitnessMachineStatus(frame(0x12, ...s16(-1500), ...s16(425), 40, 51));
    expect(status).toEqual({
      opCode: 0x12,
      kind: "indoor-bike-simulation",
      simulation: { windSpeedMs: -1.5, gradePercent: 4.25, crr: 0.004, cw: 0.51 },
    });
  });

  it("reads a negative grade (descent)", () => {
    const status = parseFitnessMachineStatus(frame(0x12, ...s16(0), ...s16(-812), 33, 60));
    expect(status.kind === "indoor-bike-simulation" && status.simulation.gradePercent).toBe(-8.12);
  });

  it("reads the target changes", () => {
    expect(parseFitnessMachineStatus(frame(0x05, ...u16(3250)))).toEqual({ opCode: 5, kind: "target-speed", kmh: 32.5 });
    expect(parseFitnessMachineStatus(frame(0x06, ...s16(-25)))).toEqual({ opCode: 6, kind: "target-incline", percent: -2.5 });
    expect(parseFitnessMachineStatus(frame(0x08, ...s16(275)))).toEqual({ opCode: 8, kind: "target-power", watts: 275 });
    expect(parseFitnessMachineStatus(frame(0x09, 150))).toEqual({ opCode: 9, kind: "target-heart-rate", bpm: 150 });
    expect(parseFitnessMachineStatus(frame(0x0a, ...u16(600)))).toEqual({ opCode: 10, kind: "targeted-expended-energy", calories: 600 });
    expect(parseFitnessMachineStatus(frame(0x0b, ...u16(9000)))).toEqual({ opCode: 11, kind: "targeted-steps", steps: 9000 });
    expect(parseFitnessMachineStatus(frame(0x0c, ...u16(4000)))).toEqual({ opCode: 12, kind: "targeted-strides", strides: 4000 });
    // UINT24: 0x01 0x86 0xA0 = 100 000 m
    expect(parseFitnessMachineStatus(frame(0x0d, 0xa0, 0x86, 0x01))).toEqual({ opCode: 13, kind: "targeted-distance", meters: 100_000 });
    expect(parseFitnessMachineStatus(frame(0x0e, ...u16(3600)))).toEqual({ opCode: 14, kind: "targeted-training-time", seconds: 3600 });
    expect(parseFitnessMachineStatus(frame(0x15, ...u16(181)))).toEqual({ opCode: 0x15, kind: "targeted-cadence", rpm: 90.5 });
    expect(parseFitnessMachineStatus(frame(0x13, ...u16(21_050)))).toEqual({ opCode: 0x13, kind: "wheel-circumference", mm: 2105 });
  });

  it("reads the resistance level in both the v1.0.1 (SINT16) and the v1.0 (UINT8) layouts", () => {
    expect(parseFitnessMachineStatus(frame(0x07, ...s16(125)))).toEqual({ opCode: 7, kind: "target-resistance", level: 12.5 });
    expect(parseFitnessMachineStatus(frame(0x07, 125))).toEqual({ opCode: 7, kind: "target-resistance", level: 12.5 });
  });

  it("reads the heart-rate zone times (2, 3 and 5 zones)", () => {
    expect(parseFitnessMachineStatus(frame(0x0f, ...u16(60), ...u16(120)))).toMatchObject({ seconds: [60, 120] });
    expect(parseFitnessMachineStatus(frame(0x10, ...u16(1), ...u16(2), ...u16(3)))).toMatchObject({ seconds: [1, 2, 3] });
    expect(parseFitnessMachineStatus(frame(0x11, ...[1, 2, 3, 4, 5].flatMap(u16)))).toMatchObject({ seconds: [1, 2, 3, 4, 5] });
  });

  it("reads the state changes", () => {
    expect(parseFitnessMachineStatus(frame(0x01))).toEqual({ opCode: 1, kind: "reset" });
    expect(parseFitnessMachineStatus(frame(0x02, 0x01))).toEqual({ opCode: 2, kind: "stopped-or-paused", control: "stop" });
    expect(parseFitnessMachineStatus(frame(0x02, 0x02))).toEqual({ opCode: 2, kind: "stopped-or-paused", control: "pause" });
    expect(parseFitnessMachineStatus(frame(0x02, 0x07))).toEqual({ opCode: 2, kind: "stopped-or-paused", control: "unknown" });
    expect(parseFitnessMachineStatus(frame(0x03))).toEqual({ opCode: 3, kind: "stopped-by-safety-key" });
    expect(parseFitnessMachineStatus(frame(0x04))).toEqual({ opCode: 4, kind: "started-or-resumed" });
    expect(parseFitnessMachineStatus(frame(0x14, 0x04))).toEqual({ opCode: 0x14, kind: "spin-down", status: "stop-pedaling" });
    expect(parseFitnessMachineStatus(frame(0xff))).toEqual({ opCode: 0xff, kind: "control-permission-lost" });
  });

  it("keeps reserved op codes as unknown", () => {
    expect(parseFitnessMachineStatus(frame(0x00))).toEqual({ opCode: 0, kind: "unknown" });
    expect(parseFitnessMachineStatus(frame(0x16, 1, 2))).toEqual({ opCode: 0x16, kind: "unknown" });
  });

  it("rejects empty and truncated frames", () => {
    expect(() => parseFitnessMachineStatus(frame())).toThrow();
    expect(() => parseFitnessMachineStatus(frame(0x12, 0, 0, 0x19, 0x01, 40))).toThrow(/0x12/);
    expect(() => parseFitnessMachineStatus(frame(0x05, 1))).toThrow();
    expect(() => parseFitnessMachineStatus(frame(0x0d, 1, 2))).toThrow();
    expect(() => parseFitnessMachineStatus(frame(0x11, ...u16(1), ...u16(2)))).toThrow();
  });
});

describe("TrainerStatusLog", () => {
  const simulation = (grade: number) => parseFitnessMachineStatus(frame(0x12, 0, 0, ...s16(grade * 100), 40, 51));

  it("has no grade until the trainer reports one", () => {
    const log = new TrainerStatusLog();
    expect(log.grade(0)).toEqual({ status: "missing" });
    log.onStatus(parseFitnessMachineStatus(frame(0x08, ...s16(200))), 0);
    expect(log.notifications).toBe(1);
    expect(log.grade(0)).toEqual({ status: "missing" });
  });

  it("reports the last grade with its age, then flags it as stale", () => {
    const log = new TrainerStatusLog();
    log.onStatus(simulation(3), 1000);
    log.onStatus(simulation(5.5), 2000);
    expect(log.simulations).toBe(2);
    expect(log.grade(4000)).toEqual({ status: "ok", value: 5.5, ageMs: 2000 });
    expect(log.grade(2000 + GRADE_STALE_MS + 1)).toMatchObject({ status: "stale", value: 5.5 });
  });

  it("rejects an implausible grade instead of using it", () => {
    const log = new TrainerStatusLog();
    log.onStatus(simulation(120), 0);
    expect(log.grade(0)).toEqual({ status: "aberrant", lastRaw: 120, ageMs: 0 });
  });

  it("forgets the grade when the trainer resets", () => {
    const log = new TrainerStatusLog();
    log.onStatus(simulation(4), 0);
    log.onStatus(parseFitnessMachineStatus(frame(0x01)), 100);
    expect(log.grade(200)).toEqual({ status: "missing" });
    expect(log.last?.status.kind).toBe("reset");
  });
});
