import { describe, expect, it } from "vitest";
import { CadenceFromCrank, parseCyclingPower } from "../src/sensors/cyclingPower";
import { FrozenHeartRate, parseHeartRate } from "../src/sensors/heartRate";
import { parseIndoorBikeData } from "../src/sensors/indoorBike";
import { inRange, LiveReadings, NEGATIVE_POWER_TOLERANCE_W, usableValue } from "../src/sensors/liveReadings";
import { PowerSources } from "../src/sensors/powerSources";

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

  it("gives no false cadence after a stop longer than the sensor's 64 s clock", () => {
    const c = new CadenceFromCrank();
    c.update({ revolutions: 0, eventTime1024: 0 }, 0);
    c.update({ revolutions: 1, eventTime1024: 700 }, 700);
    // 64.1 s later the clock has wrapped to almost the same time: one revolution would read as about 580 rpm.
    expect(c.update({ revolutions: 2, eventTime1024: 806 }, 64_800)).toBeUndefined();
    expect(c.update({ revolutions: 3, eventTime1024: 806 + 683 }, 65_467)).toBeCloseTo(89.96, 1);
  });

  it("stays at 0 on the first revolution after a stop, then follows the pedals", () => {
    const c = new CadenceFromCrank();
    c.update({ revolutions: 0, eventTime1024: 0 }, 0);
    c.update({ revolutions: 1, eventTime1024: 700 }, 700);
    expect(c.update({ revolutions: 2, eventTime1024: 700 + 10_240 }, 10_700)).toBe(0);
    expect(c.update({ revolutions: 3, eventTime1024: 700 + 10_240 + 1024 }, 11_700)).toBeCloseTo(60);
  });

  it("gives no cadence when the sensor restarts its counters", () => {
    const c = new CadenceFromCrank();
    c.update({ revolutions: 500, eventTime1024: 5000 }, 0);
    c.update({ revolutions: 501, eventTime1024: 5683 }, 667);
    expect(c.update({ revolutions: 1, eventTime1024: 683 }, 1334)).toBeUndefined();
    expect(c.update({ revolutions: 2, eventTime1024: 1366 }, 2001)).toBeCloseTo(89.96, 1);
  });
});

describe("PowerSources", () => {
  const turning = (n: number) => ({ revolutions: n, eventTime1024: (n * 683) % 65_536 });

  it("reads cadence from Fitness Machine when the announced crank counter never moves", () => {
    const s = new PowerSources();
    const stuck = { power: 200, crank: { revolutions: 0, eventTime1024: 0 } };
    s.cyclingPower(stuck, 0);
    expect(s.indoorBike({ power: 201, cadence: 88 }, 100)).toEqual({ cadence: 88 });
    expect(s.cyclingPower(stuck, 5000)).toEqual({ power: 200 });
    expect(s.indoorBike({ power: 201, cadence: 89 }, 5100)).toEqual({ cadence: 89 });
  });

  it("prefers the crank counter once it turns", () => {
    const s = new PowerSources();
    s.cyclingPower({ power: 200, crank: turning(0) }, 0);
    expect(s.cyclingPower({ power: 200, crank: turning(1) }, 667).cadence).toBeCloseTo(89.96, 1);
    expect(s.indoorBike({ power: 201, cadence: 70 }, 700)).toEqual({});
  });

  it("falls back on Fitness Machine while Cycling Power is silent, and only then", () => {
    const s = new PowerSources();
    s.cyclingPower({ power: 200, crank: turning(0) }, 0);
    s.cyclingPower({ power: 200, crank: turning(1) }, 667);
    expect(s.indoorBike({ power: 210, cadence: 91 }, 3000)).toEqual({});
    expect(s.indoorBike({ power: 210, cadence: 91 }, 4000)).toEqual({ power: 210, cadence: 91 });
    s.cyclingPower({ power: 205 }, 4500);
    expect(s.indoorBike({ power: 210 }, 4600)).toEqual({});
  });

  it("reports a crank counter at rest as 0 when there is no other cadence", () => {
    const s = new PowerSources();
    s.cyclingPower({ power: 0, crank: turning(0) }, 0);
    expect(s.cyclingPower({ power: 0, crank: turning(0) }, 4000)).toEqual({ power: 0, cadence: 0 });
  });
});

describe("FrozenHeartRate", () => {
  it("spots the same value repeated without skin contact", () => {
    const f = new FrozenHeartRate();
    expect(f.update({ bpm: 142, contact: false }, 0)).toBe(false);
    expect(f.update({ bpm: 142, contact: false }, 10_000)).toBe(false);
    expect(f.update({ bpm: 142, contact: false }, 11_000)).toBe(true);
    expect(f.update({ bpm: 143, contact: false }, 12_000)).toBe(false);
  });

  it("never doubts a steady heart rate with contact, or from a strap that does not report it", () => {
    for (const m of [{ bpm: 142, contact: true }, { bpm: 142 }]) {
      const f = new FrozenHeartRate();
      f.update(m, 0);
      expect(f.update(m, 60_000)).toBe(false);
    }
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

  it("reads a slightly negative power as 0 W, and flags anything lower", () => {
    const r = new LiveReadings();
    for (const watts of [-2, NEGATIVE_POWER_TOLERANCE_W]) {
      r.set("power", watts, 1000);
      expect(r.get("power", 1000)).toMatchObject({ status: "ok", value: 0 });
      expect(r.get("power", 5000)).toMatchObject({ status: "stale", lastRaw: 0 });
    }
    r.set("power", NEGATIVE_POWER_TOLERANCE_W - 1, 1000);
    expect(r.get("power", 1000)).toEqual({ status: "aberrant", lastRaw: NEGATIVE_POWER_TOLERANCE_W - 1, ageMs: 0 });
  });

  it("tolerates negative values for power only", () => {
    const accepted = (metric: "power" | "hr" | "cadence", values: number[]) => values.filter((v) => inRange(metric, v));
    expect(accepted("power", [NaN, -Infinity, -51, -50, -1, 0, 2500, 2501])).toEqual([-50, -1, 0, 2500]);
    expect(accepted("hr", [-1, 0, 29, 30, 230, 231])).toEqual([30, 230]);
    expect(accepted("cadence", [-1, 0, 200, 201])).toEqual([0, 200]);
  });

  it("converts a raw reading to the value to use", () => {
    const usable = (metric: "power" | "hr" | "cadence", values: number[]) => values.map((v) => usableValue(metric, v));
    expect(usable("power", [NaN, Infinity, -51, -50, -2, 0, 250, 2500, 2501])).toEqual([undefined, undefined, undefined, 0, 0, 0, 250, 2500, undefined]);
    expect(usable("hr", [29, 30, 230, 231])).toEqual([undefined, 30, 230, undefined]);
    expect(usable("cadence", [-1, 0, 200, 201])).toEqual([undefined, 0, 200, undefined]);
  });
});
