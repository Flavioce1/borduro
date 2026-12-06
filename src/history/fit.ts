import FitParser from "fit-file-parser";
import type { Sample } from "../types";

interface RawRecord {
  timestamp?: Date | string;
  power?: number;
  heart_rate?: number;
  cadence?: number;
  speed?: number;
  distance?: number;
}

/**
 * Reads a FIT file (activity recorded by Zwift, Garmin, Wahoo...)
 * and returns samples timed in seconds from the first record.
 * Records without power are skipped.
 */
export async function parseFit(buffer: Buffer | ArrayBuffer): Promise<Sample[]> {
  return (await parseFitDetailed(buffer)).samples;
}

/** Like parseFit, but also returns the absolute time of the first record (Unix epoch ms). */
export function parseFitDetailed(
  buffer: Buffer | ArrayBuffer,
): Promise<{ startMs: number | undefined; samples: Sample[] }> {
  const parser = new FitParser({ force: true, mode: "list" });
  return new Promise((resolve, reject) => {
    parser.parse(buffer as never, (error: unknown, data: unknown) => {
      if (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      const records = (data as { records?: RawRecord[] } | undefined)?.records ?? [];
      const first = records.find((r) => r.timestamp !== undefined)?.timestamp;
      resolve({
        startMs: first === undefined ? undefined : new Date(first).getTime(),
        samples: recordsToSamples(records),
      });
    });
  });
}

/** Exported for tests: converts raw records into samples. */
export function recordsToSamples(records: readonly RawRecord[]): Sample[] {
  const withTime = records.filter(
    (r): r is RawRecord & { timestamp: Date | string } => r.timestamp !== undefined,
  );
  if (withTime.length === 0) return [];
  const toMs = (r: { timestamp: Date | string }) => new Date(r.timestamp).getTime();
  const start = toMs(withTime[0] as { timestamp: Date | string });

  const samples: Sample[] = [];
  for (const r of withTime) {
    if (typeof r.power !== "number") continue;
    const sample: Sample = { t: (toMs(r) - start) / 1000, power: r.power };
    if (typeof r.heart_rate === "number") sample.hr = r.heart_rate;
    if (typeof r.cadence === "number") sample.cadence = r.cadence;
    if (typeof r.speed === "number") sample.speedKmh = r.speed * 3.6;
    if (typeof r.distance === "number") sample.distanceM = r.distance;
    samples.push(sample);
  }
  return samples;
}
