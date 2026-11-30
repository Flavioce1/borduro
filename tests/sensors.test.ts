import { describe, expect, it } from "vitest";
import { CadenceFromCrank, parseCyclingPower } from "../src/sensors/cyclingPower";
import { parseHeartRate } from "../src/sensors/heartRate";
import { parseIndoorBikeData } from "../src/sensors/indoorBike";
import { LiveReadings } from "../src/sensors/liveReadings";

/** Fabrique une trame Bluetooth a partir d'octets, comme celles recues du capteur. */
const frame = (...bytes: number[]) => new DataView(new Uint8Array(bytes).buffer);
const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];

describe("parseCyclingPower", () => {
  it("lit la puissance seule", () => {
    expect(parseCyclingPower(frame(...u16(0), ...u16(250)))).toEqual({ power: 250 });
  });

  it("lit les tours de pedalier apres les champs optionnels", () => {
    // flags : equilibre (bit 0) + roue (bit 4) + pedalier (bit 5)
    const flags = (1 << 0) | (1 << 4) | (1 << 5);
    const view = frame(...u16(flags), ...u16(312), 50, 1, 0, 0, 0, ...u16(0), ...u16(1234), ...u16(40960));
    expect(parseCyclingPower(view)).toEqual({ power: 312, crank: { revolutions: 1234, eventTime1024: 40960 } });
  });

  it("refuse une trame tronquee", () => {
    expect(() => parseCyclingPower(frame(0x20, 0, 10, 0))).toThrow();
    expect(() => parseCyclingPower(frame(0, 0))).toThrow();
  });
});

describe("CadenceFromCrank", () => {
  it("calcule 90 tr/min (3 tours en 2 s)", () => {
    const c = new CadenceFromCrank();
    expect(c.update({ revolutions: 10, eventTime1024: 0 }, 0)).toBeUndefined();
    expect(c.update({ revolutions: 13, eventTime1024: 2048 }, 2000)).toBeCloseTo(90);
  });

  it("gere le passage des compteurs par zero", () => {
    const c = new CadenceFromCrank();
    c.update({ revolutions: 65535, eventTime1024: 65000 }, 0);
    // 1 tour, 1024 ticks plus tard (en passant par 0) = 1 tour/s = 60 tr/min
    expect(c.update({ revolutions: 0, eventTime1024: (65000 + 1024) % 65536 }, 1000)).toBeCloseTo(60);
  });

  it("garde la cadence entre deux tours, puis passe a 0 quand on arrete de pedaler", () => {
    const c = new CadenceFromCrank(3000);
    c.update({ revolutions: 0, eventTime1024: 0 }, 0);
    c.update({ revolutions: 1, eventTime1024: 683 }, 700);
    expect(c.update({ revolutions: 1, eventTime1024: 683 }, 1500)).toBeCloseTo(89.96, 1);
    expect(c.update({ revolutions: 1, eventTime1024: 683 }, 4000)).toBe(0);
  });
});

describe("parseHeartRate", () => {
  it("lit un bpm sur 8 bits", () => {
    expect(parseHeartRate(frame(0x00, 152))).toEqual({ bpm: 152 });
  });
  it("lit un bpm sur 16 bits et l'etat du contact", () => {
    expect(parseHeartRate(frame(0x01 | 0x04, ...u16(171)))).toEqual({ bpm: 171, contact: false });
    expect(parseHeartRate(frame(0x04 | 0x02, 140))).toEqual({ bpm: 140, contact: true });
  });
  it("refuse une trame tronquee", () => {
    expect(() => parseHeartRate(frame(0x01, 10))).toThrow();
  });
});

describe("parseIndoorBikeData", () => {
  it("lit vitesse, cadence et puissance", () => {
    // bit 0 a 0 = vitesse presente ; bit 2 cadence ; bit 6 puissance
    const flags = (1 << 2) | (1 << 6);
    const view = frame(...u16(flags), ...u16(3250), ...u16(184), ...u16(275));
    expect(parseIndoorBikeData(view)).toEqual({ speedKmh: 32.5, cadence: 92, power: 275 });
  });
  it("saute les champs non utilises", () => {
    // pas de vitesse (bit 0 a 1), distance (bit 4, 3 octets), resistance (bit 5), puissance (bit 6)
    const flags = 1 | (1 << 4) | (1 << 5) | (1 << 6);
    const view = frame(...u16(flags), 1, 2, 3, ...u16(40), ...u16(198));
    expect(parseIndoorBikeData(view)).toEqual({ power: 198 });
  });
});

describe("LiveReadings", () => {
  it("signale une valeur manquante, trop ancienne ou aberrante au lieu de l'utiliser", () => {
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
