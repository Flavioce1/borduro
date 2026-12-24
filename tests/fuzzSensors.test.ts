import { describe, expect, it } from "vitest";
import { CadenceFromCrank, parseCyclingPower } from "../src/sensors/cyclingPower";
import { parseFitnessMachineStatus } from "../src/sensors/fitnessMachineStatus";
import { parseHeartRate } from "../src/sensors/heartRate";
import { parseIndoorBikeData } from "../src/sensors/indoorBike";
import { forSeeds, type Random } from "./fixtures/random";

/**
 * Thousands of made-up Bluetooth notifications. The encoders below are written from the Bluetooth specifications, not
 * from the parsers, and put a random value in every field, including the ones the app does not use.
 */

type Field = { size: 1 | 2 | 3 | 4; signed?: boolean };
const U8: Field = { size: 1 };
const U16: Field = { size: 2 };
const S16: Field = { size: 2, signed: true };
const U24: Field = { size: 3 };
const U32: Field = { size: 4 };

/** Little-endian bytes under construction, with a random value for every field nobody reads. */
class Frame {
  readonly bytes: number[] = [];
  constructor(private readonly random: Random) {}

  put(field: Field, value: number): number {
    for (let i = 0; i < field.size; i++) this.bytes.push(Math.floor(value / 256 ** i) & 0xff);
    return value;
  }

  any(field: Field): number {
    const span = 256 ** field.size;
    const min = field.signed ? -span / 2 : 0;
    return this.put(field, this.random.chance(0.2) ? this.random.pick([min, 0, min + span - 1]) : this.random.int(min, min + span - 1));
  }

  /** As the browser hands it over: a view that may sit in the middle of a larger buffer. */
  view(length = this.bytes.length): DataView {
    const before = this.random.int(0, 3);
    const buffer = Uint8Array.from([...this.random.bytes(before), ...this.bytes.slice(0, length), ...this.random.bytes(3)]);
    return new DataView(buffer.buffer, before, Math.min(length, this.bytes.length));
  }
}

/** Cycling Power Measurement (0x2A63): 16 bits of flags, power, then the optional fields in the order of the flags. */
function cyclingPower(random: Random) {
  const frame = new Frame(random);
  // Bits 13 to 15 are reserved for future use.
  const flags = frame.put(U16, random.int(0, 0x1fff));
  const has = (bit: number) => (flags & (1 << bit)) !== 0;
  const expected: ReturnType<typeof parseCyclingPower> = { power: frame.any(S16) };
  let needed = frame.bytes.length;
  if (has(0)) frame.any(U8); // pedal power balance
  if (has(2)) frame.any(U16); // accumulated torque
  if (has(4)) frame.any(U32), frame.any(U16); // wheel revolutions and time
  if (has(5)) {
    expected.crank = { revolutions: frame.any(U16), eventTime1024: frame.any(U16) };
    needed = frame.bytes.length;
  }
  if (has(6)) frame.any(S16), frame.any(S16); // extreme forces
  if (has(7)) frame.any(S16), frame.any(S16); // extreme torques
  if (has(8)) frame.any(U24); // extreme angles
  if (has(9)) frame.any(U16); // top dead spot
  if (has(10)) frame.any(U16); // bottom dead spot
  if (has(11)) frame.any(U16); // accumulated energy
  return { frame, expected, needed };
}

/** Heart Rate Measurement (0x2A37). */
function heartRate(random: Random) {
  const frame = new Frame(random);
  const flags = frame.put(U8, random.int(0, 0x1f));
  const expected: ReturnType<typeof parseHeartRate> = { bpm: flags & 1 ? frame.any(U16) : frame.any(U8) };
  // Bits 1 and 2: contact detected, contact supported.
  if (flags & 4) expected.contact = (flags & 2) !== 0;
  const needed = frame.bytes.length;
  if (flags & 8) frame.any(U16); // energy expended
  if (flags & 16) for (let i = random.int(1, 7); i > 0; i--) frame.any(U16); // RR intervals
  return { frame, expected, needed };
}

/** Indoor Bike Data (0x2AD2): bit 0 set means that the speed is NOT there. */
function indoorBike(random: Random) {
  const frame = new Frame(random);
  const flags = frame.put(U16, random.int(0, 0x1fff));
  const has = (bit: number) => (flags & (1 << bit)) !== 0;
  const expected: ReturnType<typeof parseIndoorBikeData> = {};
  let needed = 2;
  const read = <T>(value: T): T => ((needed = frame.bytes.length), value);
  if (!has(0)) expected.speedKmh = read(frame.any(U16)) / 100;
  if (has(1)) frame.any(U16); // average speed
  if (has(2)) expected.cadence = read(frame.any(U16)) / 2;
  if (has(3)) frame.any(U16); // average cadence
  if (has(4)) frame.any(U24); // total distance
  if (has(5)) frame.any(S16); // resistance level
  if (has(6)) expected.power = read(frame.any(S16));
  if (has(7)) frame.any(S16); // average power
  if (has(8)) frame.any(U16), frame.any(U16), frame.any(U8); // energy: total, per hour, per minute
  if (has(9)) expected.hr = read(frame.any(U8));
  if (has(10)) frame.any(U8); // metabolic equivalent
  if (has(11)) frame.any(U16); // elapsed time
  if (has(12)) frame.any(U16); // remaining time
  return { frame, expected, needed };
}

/** Fitness Machine Status (0x2ADA), Table 4.26: an op code and its parameter. */
function machineStatus(random: Random) {
  const frame = new Frame(random);
  const plain = { 0x01: "reset", 0x03: "stopped-by-safety-key", 0x04: "started-or-resumed", 0xff: "control-permission-lost" } as const;
  const one = {
    0x05: [U16, "target-speed", "kmh", 100], 0x06: [S16, "target-incline", "percent", 10], 0x08: [S16, "target-power", "watts", 1],
    0x09: [U8, "target-heart-rate", "bpm", 1], 0x0a: [U16, "targeted-expended-energy", "calories", 1], 0x0b: [U16, "targeted-steps", "steps", 1],
    0x0c: [U16, "targeted-strides", "strides", 1], 0x0d: [U24, "targeted-distance", "meters", 1], 0x0e: [U16, "targeted-training-time", "seconds", 1],
    0x13: [U16, "wheel-circumference", "mm", 10], 0x15: [U16, "targeted-cadence", "rpm", 2],
  } as const;
  const zones = { 0x0f: 2, 0x10: 3, 0x11: 5 } as const;
  const opCode = frame.put(U8, random.chance(0.1) ? random.pick([0x00, 0x16, 0x7f, 0xfe]) : random.pick([0x02, 0x07, 0x12, 0x14, ...[plain, one, zones].flatMap((t) => Object.keys(t).map(Number))]));
  const expected = (): object => {
    if (opCode in plain) return { kind: plain[opCode as keyof typeof plain] };
    if (opCode in one) {
      const [field, kind, key, scale] = one[opCode as keyof typeof one];
      return { kind, [key]: frame.any(field) / scale };
    }
    if (opCode in zones) return { kind: "targeted-time-in-zones", seconds: Array.from({ length: zones[opCode as keyof typeof zones] }, () => frame.any(U16)) };
    if (opCode === 0x02) return { kind: "stopped-or-paused", control: { 1: "stop", 2: "pause" }[frame.any(U8)] ?? "unknown" };
    // SINT16 in v1.0.1, UINT8 in v1.0: both exist.
    if (opCode === 0x07) return { kind: "target-resistance", level: frame.any(random.pick([U8, S16])) / 10 };
    if (opCode === 0x14) return { kind: "spin-down", status: { 1: "requested", 2: "success", 3: "error", 4: "stop-pedaling" }[frame.any(U8)] ?? "unknown" };
    if (opCode !== 0x12) return { kind: "unknown" };
    const simulation = { windSpeedMs: frame.any(S16) / 1000, gradePercent: frame.any(S16) / 100, crr: frame.any(U8) / 10_000, cw: frame.any(U8) / 100 };
    return { kind: "indoor-bike-simulation", simulation };
  };
  const value = { opCode, ...expected() };
  return { frame, expected: value, needed: frame.bytes.length };
}

const READERS = [
  { name: "Cycling Power Measurement", make: cyclingPower, parse: parseCyclingPower },
  { name: "Heart Rate Measurement", make: heartRate, parse: parseHeartRate },
  { name: "Indoor Bike Data", make: indoorBike, parse: parseIndoorBikeData },
  { name: "Fitness Machine Status", make: machineStatus, parse: parseFitnessMachineStatus },
] as const;

/** What a reader says of some bytes: the values, or that it refuses them. */
function read(parse: (view: DataView) => unknown, view: DataView): unknown {
  try {
    return parse(view);
  } catch (e) {
    // A RangeError would mean that the reader only stopped because the browser caught it reading past the end.
    if (e instanceof RangeError || e instanceof TypeError) throw e;
    return "refused";
  }
}

describe.each(READERS)("$name", ({ make, parse }) => {
  it("gives back the values sent, whatever the optional fields", async () => {
    await forSeeds(3000, (random) => {
      const { frame, expected } = make(random);
      expect(parse(frame.view())).toEqual(expected);
    });
  });

  it("never reads a value from bytes that did not arrive", async () => {
    await forSeeds(1500, (random) => {
      const { frame, expected, needed } = make(random);
      const length = random.int(0, frame.bytes.length - 1);
      const got = read(parse, frame.view(length));
      if (length < needed && !(frame.bytes[0] === 0x07 && make === (machineStatus as unknown) && length === 2)) expect(got).toBe("refused");
      else if (got !== "refused" && length >= needed) expect(got).toEqual(expected);
    });
  });

  it("gives finite numbers or refuses, whatever the bytes", async () => {
    await forSeeds(1500, (random) => {
      const bytes = random.chance(0.5) ? random.bytes(random.int(0, 24)) : random.damageBytes(Uint8Array.from(make(random).frame.bytes));
      const walk = (value: unknown): void => {
        if (typeof value === "number") expect(Number.isFinite(value)).toBe(true);
        else if (value && typeof value === "object") Object.values(value).forEach(walk);
      };
      walk(read(parse, new DataView(bytes.buffer)));
    });
  });
});

/** A crank turned for a while at each cadence: the time (s) of each full revolution, and how many there are at `t`. */
function crank(phases: readonly { s: number; rpm: number }[]) {
  const revolutionAt = [0];
  let t = 0;
  let turned = 0;
  for (const { s, rpm } of phases) {
    const end = turned + (s * rpm) / 60;
    for (let n = Math.floor(turned) + 1; rpm > 0 && n <= end; n++) revolutionAt.push(t + ((n - turned) * 60) / rpm);
    turned = end;
    t += s;
  }
  return { totalS: t, revolutionAt, count: (at: number) => revolutionAt.findLastIndex((r) => r <= at) };
}

describe("cadence from the crank counters", () => {
  it("follows the pedals over stops, lost notifications and counters that wrap", async () => {
    await forSeeds(600, (random) => {
      const phases = Array.from({ length: random.int(1, 6) }, () => ({ s: random.pick([2, 5, 10, 40, 70, 130]), rpm: random.chance(0.35) ? 0 : random.int(25, 180) }));
      const { totalS, revolutionAt, count } = crank(phases);
      const start = { revolutions: random.int(0, 65_535), eventTime1024: random.int(0, 65_535) };
      const everyS = random.pick([0.25, 0.5, 1]);
      const cadence = new CadenceFromCrank();
      let before: number | undefined;
      let clock = 0;
      let changedMs = 0;
      let rested = false;
      let seenTurning = false;
      // Connected at any moment of the ride, pedals turning or not.
      for (let t = random.next() * totalS * 0.8; t < totalS; t += everyS * (random.chance(0.05) ? random.int(2, 30) : 1)) {
        const n = count(t);
        const seconds = revolutionAt[n] as number;
        const eventTime1024 = (start.eventTime1024 + Math.floor(seconds * 1024)) % 65_536;
        const got = cadence.update({ revolutions: (start.revolutions + n) % 65_536, eventTime1024 }, t * 1000);
        // A turn exactly 64 s after the last one looks like no turn at all: it is left out.
        const turned = n !== before && eventTime1024 !== clock;
        if (before === undefined) expect(got).toBeUndefined();
        else if (!turned) {
          if (t * 1000 - changedMs > 3000) {
            expect(got).toBe(0);
            rested = true;
          }
        } else {
          const rpm = ((n - before) * 60) / (seconds - (revolutionAt[before] as number));
          // Connected at the very end of a stop of more than a minute: the counters alone cannot tell how long it was.
          const unknowable = !seenTurning && !rested && seconds - (revolutionAt[before] as number) >= 64;
          seenTurning = true;
          // Undefined or 0 only when nothing says how long the last revolutions took.
          if (!got) expect(unknowable || rested || t * 1000 - changedMs > 59_000 || rpm < 20.1).toBe(true);
          else if (!unknowable) expect(Math.abs(got / rpm - 1)).toBeLessThan(0.01);
        }
        if (turned || before === undefined) {
          changedMs = t * 1000;
          rested = false;
        }
        before = n;
        clock = eventTime1024;
      }
    });
  });

  it("gives no made-up cadence on the first turn of the pedals of a sensor connected at rest", () => {
    const cadence = new CadenceFromCrank();
    // The last revolution was an hour ago: on a clock that wraps every 64 s, it can look half a second old.
    for (let s = 0; s <= 10; s++) cadence.update({ revolutions: 7, eventTime1024: 1000 }, s * 1000);
    expect(cadence.update({ revolutions: 8, eventTime1024: 1512 }, 11_000)).toBe(0);
    expect(cadence.update({ revolutions: 9, eventTime1024: 1512 + 1024 }, 12_000)).toBeCloseTo(60);
  });
});
