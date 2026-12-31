import FitParser from "fit-file-parser";
import { usableValue } from "../sensors/liveReadings";
import type { Sample } from "../types";

interface RawRecord {
  timestamp?: Date | string;
  power?: number;
  heart_rate?: number;
  cadence?: number;
  speed?: number;
  distance?: number;
  altitude?: number;
  enhanced_altitude?: number;
}

interface RawSession {
  start_time?: Date | string;
  /** Seconds, pauses left out. */
  total_timer_time?: number;
  total_elapsed_time?: number;
}

/**
 * Reads a FIT file (activity recorded by Zwift, Garmin, Wahoo...)
 * and returns samples timed in seconds from the first record.
 * Records without power are skipped.
 */
export async function parseFit(buffer: Buffer | ArrayBuffer): Promise<Sample[]> {
  return (await parseFitDetailed(buffer)).samples;
}

/**
 * True for a FIT file still being recorded: Zwift writes the ride to its dated file every ~40 s
 * but only fills in the header's data size when the ride is saved, so the size reads 0.
 */
export function isRecordingFit(header: Uint8Array): boolean {
  if (header.length < 12) return false;
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const isFit = String.fromCharCode(...header.subarray(8, 12)) === ".FIT";
  return isFit && view.getUint32(4, true) === 0;
}

/** Declares every byte written so far, so a file still being recorded can be parsed. */
function readableFit(buffer: Buffer | ArrayBuffer): Buffer | ArrayBuffer {
  const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : buffer;
  if (!isRecordingFit(bytes)) return buffer;
  const headerSize = bytes[0] ?? 0;
  // No room is added for the missing CRC: the file can stop in the middle of a record, whose power or distance would
  // then be read from those zeros.
  const copy = Buffer.from(bytes);
  copy.writeUInt32LE(bytes.length - headerSize, 4);
  return copy;
}

/** The longest rides, recorded every second by the most talkative devices, stay well under both. */
export const MAX_FIT_BYTES = 32 * 1024 * 1024;
const MAX_FIT_FIELDS = 10_000_000;

/**
 * Fields the parser would decode, counted by walking the messages the way it does, without decoding them.
 * Stops past the limit, or where the parser stops with an error.
 */
function countFields(bytes: Uint8Array): number {
  const at = (i: number) => bytes[i] ?? 0;
  const dataSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true);
  // A file still being recorded declares no size yet: all of it is read (see readableFit).
  const end = isRecordingFit(bytes) ? bytes.length : Math.min(bytes.length, at(0) + dataSize);
  /** What each of the 16 local messages holds, as last defined. */
  const layouts = new Map<number, { fields: number; size: number; leadingTimeSize: number }>();
  let count = 0;
  let i = at(0);
  while (i < end && count <= MAX_FIT_FIELDS) {
    const header = at(i);
    const compressedTime = (header & 0x80) !== 0;
    if (!compressedTime && (header & 0x40) !== 0) {
      const hasDeveloperFields = (header & 0x20) !== 0;
      const native = at(i + 5);
      const developerStart = i + 6 + native * 3 + 1;
      const developer = hasDeveloperFields ? at(developerStart - 1) : 0;
      let size = 0;
      for (let k = 0; k < native; k++) size += at(i + 7 + k * 3);
      for (let k = 0; k < developer; k++) size += at(developerStart + 1 + k * 3);
      const fields = native + developer;
      // A compressed header carries the time itself: the time field, when first, is then not written.
      layouts.set(header & 0x0f, { fields, size, leadingTimeSize: native > 0 && at(i + 6) === 253 ? at(i + 7) : 0 });
      count += 1 + fields;
      i += 6 + fields * 3 + (hasDeveloperFields ? 1 : 0);
    } else {
      const layout = layouts.get(compressedTime ? (header & 0x60) >> 5 : header & 0x0f);
      if (!layout) break;
      count += 1 + layout.fields;
      i += 1 + layout.size - (compressedTime ? layout.leadingTimeSize : 0);
    }
  }
  return count;
}

/**
 * Throws for a file too heavy to be a ride. A FIT file declares its own layout and the parser has no limit: a damaged
 * file must not freeze the app or fill its memory each time the rides are read.
 */
export function checkFitWeight(buffer: Uint8Array | ArrayBuffer): void {
  const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : buffer;
  if (bytes.length > MAX_FIT_BYTES) throw new Error("FIT file too large");
  if (bytes.length >= 12 && countFields(bytes) > MAX_FIT_FIELDS) throw new Error("FIT file too heavy to read");
}

const CRC_TABLE = [
  0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400,
] as const;

/**
 * Whether the checksum at the end of a FIT file matches its content. The parser says nothing of a wrong one when it is
 * asked to read the file all the same.
 */
export function hasValidCrc(bytes: Uint8Array): boolean {
  if (bytes.length < 12 || isRecordingFit(bytes)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = view.getUint8(0) + view.getUint32(4, true);
  if (end + 2 > bytes.length) return false;
  let crc = 0;
  for (let i = 0; i < end; i++) {
    const byte = bytes[i] as number;
    crc = (crc >> 4) ^ (CRC_TABLE[crc & 0xf] as number) ^ (CRC_TABLE[byte & 0xf] as number);
    crc = (crc >> 4) ^ (CRC_TABLE[crc & 0xf] as number) ^ (CRC_TABLE[byte >> 4] as number);
  }
  return crc === view.getUint16(end, true);
}

/** No ride lasts this long: a record further than this from the middle of the file has a wrong clock. */
const MAX_FROM_MIDDLE_MS = 48 * 3_600_000;

/**
 * Drops records dated far from the rest of the ride. A device whose clock is not set yet writes its first records
 * in 1989; kept, one of them would stretch the ride over decades and make the whole file unusable.
 */
export function withoutStrayTimes<T extends { timestamp?: Date | string }>(records: readonly T[]): T[] {
  const times = records.map((r) => (r.timestamp === undefined ? NaN : new Date(r.timestamp).getTime()));
  const known = times.filter(Number.isFinite).sort((a, b) => a - b);
  const middle = known[Math.floor(known.length / 2)];
  if (middle === undefined) return [...records];
  return records.filter((_, i) => !(Math.abs((times[i] as number) - middle) > MAX_FROM_MIDDLE_MS));
}

const timeOf = (time: Date | string | undefined): number => (time === undefined ? NaN : new Date(time).getTime());

/** The earliest record. A device that corrects its clock during the ride can date the first ones after the next. */
const startOf = (records: readonly RawRecord[]): number | undefined => {
  const times = records.map((r) => timeOf(r.timestamp)).filter(Number.isFinite);
  return times.length > 0 ? times.reduce((a, b) => Math.min(a, b)) : undefined;
};

/** The records of a FIT file, those with a wrong clock left out, and its session messages. */
function decodeFit(buffer: Buffer | ArrayBuffer): Promise<{ records: RawRecord[]; sessions: RawSession[] }> {
  const parser = new FitParser({ force: true, mode: "list" });
  return new Promise((resolve, reject) => {
    const file = readableFit(buffer);
    checkFitWeight(file);
    parser.parse(file as never, (error: unknown, data: unknown) => {
      if (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      const { records = [], sessions = [] } = (data ?? {}) as { records?: RawRecord[]; sessions?: RawSession[] };
      resolve({ records: withoutStrayTimes(records), sessions });
    });
  });
}

/** Like parseFit, but also returns the absolute time of the first record (Unix epoch ms). */
export async function parseFitDetailed(
  buffer: Buffer | ArrayBuffer,
): Promise<{ startMs: number | undefined; samples: Sample[] }> {
  const { records } = await decodeFit(buffer);
  return { startMs: startOf(records), samples: recordsToSamples(records) };
}

export interface FitRide {
  startMs: number;
  /** Without the pauses when a session message gives it, else from the first record to the last. */
  durationS: number;
  /** The first record: the samples are timed from it. */
  recordsStartMs: number;
  samples: Sample[];
}

/**
 * A whole ride file, with the start and duration of its session message when it has a believable one: not every
 * exporter writes it, and a device can write it with a wrong clock. Undefined when no record has a time.
 */
export async function parseFitRide(buffer: Buffer | ArrayBuffer): Promise<FitRide | undefined> {
  const { records, sessions } = await decodeFit(buffer);
  const recordsStartMs = startOf(records);
  if (recordsStartMs === undefined) return undefined;
  const recordsEndMs = records.reduce((end, r) => Math.max(end, timeOf(r.timestamp) || end), recordsStartMs);

  // A file can hold several sessions, one after the other.
  const sessionStartMs = sessions.reduce((start, s) => Math.min(start, timeOf(s.start_time)), Infinity);
  const sessionS = sessions.reduce((sum, s) => {
    const seconds = s.total_timer_time ?? s.total_elapsed_time;
    return sum + (typeof seconds === "number" ? seconds : NaN);
  }, 0);
  return {
    startMs: Math.abs(sessionStartMs - recordsStartMs) <= MAX_FROM_MIDDLE_MS ? sessionStartMs : recordsStartMs,
    durationS: sessionS > 0 && sessionS * 1000 <= 2 * MAX_FROM_MIDDLE_MS ? sessionS : (recordsEndMs - recordsStartMs) / 1000,
    recordsStartMs,
    samples: recordsToSamples(records),
  };
}

/** Exported for tests: converts raw records into samples. */
export function recordsToSamples(records: readonly RawRecord[]): Sample[] {
  const withTime = records.filter(
    (r): r is RawRecord & { timestamp: Date | string } => r.timestamp !== undefined,
  );
  const start = startOf(withTime);
  if (start === undefined) return [];
  const toMs = (r: { timestamp: Date | string }) => new Date(r.timestamp).getTime();

  const samples: Sample[] = [];
  for (const r of withTime) {
    const power = typeof r.power === "number" ? usableValue("power", r.power) : undefined;
    if (power === undefined) continue;
    const sample: Sample = { t: (toMs(r) - start) / 1000, power };
    // 0 is a file written without a heart-rate sensor: nothing was measured, and nothing is lost.
    if (typeof r.heart_rate === "number" && r.heart_rate > 0) sample.hr = r.heart_rate;
    if (typeof r.cadence === "number") sample.cadence = r.cadence;
    if (typeof r.speed === "number") sample.speedKmh = r.speed * 3.6;
    if (typeof r.distance === "number") sample.distanceM = r.distance;
    // The 32-bit field has the finer range; older devices only write the 16-bit one.
    const altitude = r.enhanced_altitude ?? r.altitude;
    if (typeof altitude === "number" && Number.isFinite(altitude)) sample.altitudeM = altitude;
    samples.push(sample);
  }
  return samples;
}
