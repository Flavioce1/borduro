import { describe, expect, it } from "vitest";
import { CadenceFromCrank, parseCyclingPower } from "../src/sensors/cyclingPower";
import { parseHeartRate } from "../src/sensors/heartRate";
import { parseIndoorBikeData } from "../src/sensors/indoorBike";
import { LiveReadings } from "../src/sensors/liveReadings";

/** Builds a Bluetooth frame from bytes, like those received from the sensor. */
const frame = (...bytes: number[]) => new DataView(new Uint8Array(bytes).buffer);
const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];

describe("parseCyclingPower", () => {
  it("reads power on its own", () => {
    expect(parseCyclingPower(frame(...u16(0), ...u16(250)))).toEqual({ power: 250 });
  });

  it("reads crank revolutions after the optional fields", () => {
    // flags: pedal balance (bit 0) + wheel (bit 4) + crank (bit 5)
    const flags = (1 << 0) | (1 << 4) | (1 << 5);
    const view = frame(...u16(flags), ...u16(312), 50, 1, 0, 0, 0, ...u16(0), ...u16(1234), ...u16(40960));
    expect(parseCyclingPower(view)).toEqual({ power: 312, crank: { revolutions: 1234, eventTime1024: 40960 } });
  });

  it("rejects a truncated frame", () => {
    expect(() => parseCyclingPower(frame(0x20, 0, 10, 0))).toThrow();
    expect(() => parseCyclingPower(frame(0, 0))).toThrow();
  });
});

describe("CadenceFromCrank", () => {
  it("computes 90 rpm (3 revolutions in 2 s)", () => {
    const c = new CadenceFromCrank();
    expect(c.update({ revolutions: 10, eventTime1024: 0 }, 0)).toBeUndefined();
    expect(c.update({ revolutions: 13, eventTime1024: 2048 }, 2000)).toBeCloseTo(90);
  });

  it("handles counter wraparound", () => {
    const c = new CadenceFromCrank();
    c.update({ revolutions: 65535, eventTime1024: 65000 }, 0);
    // 1 revolution, 1024 ticks later (wrapping through 0) = 1 rev/s = 60 rpm
    expect(c.update({ revolutions: 0, eventTime1024: (65000 + 1024) % 65536 }, 1000)).toBeCloseTo(60);
  });

  it("keeps cadence between revolutions, then drops to 0 when pedaling stops", () => {
    const c = new CadenceFromCrank(3000);
    c.update({ revolutions: 0, eventTime1024: 0 }, 0);
    c.update({ revolutions: 1, eventTime1024: 683 }, 700);
    expect(c.update({ revolutions: 1, eventTime1024: 683 }, 1500)).toBeCloseTo(89.96, 1);
    expect(c.update({ revolutions: 1, eventTime1024: 683 }, 4000)).toBe(0);
  });
});

describe("parseHeartRate", () => {
  it("reads an 8-bit bpm", () => {
    expect(parseHeartRate(frame(0x00, 152))).toEqual({ bpm: 152 });
  });
  it("reads a 16-bit bpm and the contact status", () => {
    expect(parseHeartRate(frame(0x01 | 0x04, ...u16(171)))).toEqual({ bpm: 171, contact: false });
    expect(parseHeartRate(frame(0x04 | 0x02, 140))).toEqual({ bpm: 140, contact: true });
  });
  it("rejects a truncated frame", () => {
    expect(() => parseHeartRate(frame(0x01, 10))).toThrow();
  });
});

describe("parseIndoorBikeData", () => {
  it("reads speed, cadence and power", () => {
    // bit 0 clear = speed present; bit 2 cadence; bit 6 power
    const flags = (1 << 2) | (1 << 6);
    const view = frame(...u16(flags), ...u16(3250), ...u16(184), ...u16(275));
    expect(parseIndoorBikeData(view)).toEqual({ speedKmh: 32.5, cadence: 92, power: 275 });
  });
  it("skips unused fields", () => {
    // no speed (bit 0 set), distance (bit 4, 3 bytes), resistance (bit 5), power (bit 6)
    const flags = 1 | (1 << 4) | (1 << 5) | (1 << 6);
    const view = frame(...u16(flags), 1, 2, 3, ...u16(40), ...u16(198));
    expect(parseIndoorBikeData(view)).toEqual({ power: 198 });
  });
});

describe("LiveReadings", () => {
  it("flags a missing, stale or implausible value instead of using it", () => {
    const r = new LiveReadings();
    expect(r.get("power", 0).status).toBe("missing");
    r.set("power", 280, 1000);
    expect(r.get("power", 1500)).toMatchObject({ status: "ok", value: 280 });
    expect(r.get("power", 5000)).toMatchObject({ status: "stale", lastRaw: 280 });
    r.set("hr", 260, 5000);
    const hr = r.get("hr", 5000);
    expect(hr.status).toBe("aberrant");
    expect(hr.value).toBeUndefined();
  });
});
