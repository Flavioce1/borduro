import FitParser from "fit-file-parser";
import { MAX_POWER_W } from "../engine/powerCurve";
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

/** The earliest record. A device that corrects its clock during the ride can date the first ones after the next. */
const startOf = (records: readonly RawRecord[]): number | undefined => {
  const times = records.map((r) => (r.timestamp === undefined ? NaN : new Date(r.timestamp).getTime())).filter(Number.isFinite);
  return times.length > 0 ? times.reduce((a, b) => Math.min(a, b)) : undefined;
};

/** Like parseFit, but also returns the absolute time of the first record (Unix epoch ms). */
export function parseFitDetailed(
  buffer: Buffer | ArrayBuffer,
): Promise<{ startMs: number | undefined; samples: Sample[] }> {
  const parser = new FitParser({ force: true, mode: "list" });
  return new Promise((resolve, reject) => {
    parser.parse(readableFit(buffer) as never, (error: unknown, data: unknown) => {
      if (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      const records = withoutStrayTimes((data as { records?: RawRecord[] } | undefined)?.records ?? []);
      resolve({ startMs: startOf(records), samples: recordsToSamples(records) });
    });
  });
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
    if (typeof r.power !== "number" || !Number.isFinite(r.power) || r.power < 0 || r.power >= MAX_POWER_W) continue;
    const sample: Sample = { t: (toMs(r) - start) / 1000, power: r.power };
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
