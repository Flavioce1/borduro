import { describe, expect, it } from "vitest";
import { parseFitDetailed } from "../src/history/fit";
import { rideStatsFromSamples } from "../src/history/rideStats";
import { progressFromSamples } from "../src/race/gameProgress";
import type { Sample } from "../src/types";
import { fitFile } from "./fixtures/fitFile";
import { forSeeds, type Random } from "./fixtures/random";

const FIT_EPOCH_S = 631_065_600;
const START_S = Date.UTC(2026, 11, 24, 18) / 1000 - FIT_EPOCH_S;

/** Field number, size, base type and "no value" of the fields a trainer game or a bike computer writes. */
const FIELDS = {
  altitude: [2, 2, 0x84, 0xffff],
  hr: [3, 1, 0x02, 0xff],
  cadence: [4, 1, 0x02, 0xff],
  distance: [5, 4, 0x86, 0xffffffff],
  power: [7, 2, 0x84, 0xffff],
  timestamp: [253, 4, 0x86, 0xffffffff],
} as const;
type Field = keyof typeof FIELDS;
const ALL = Object.keys(FIELDS) as Field[];

/** A valid ride as another device could write it: its own order of fields, byte order, gaps and clock corrections. */
function oddRide(r: Random): { file: Buffer; records: Record<Field, number>[] } {
  const big = r.chance(0.3);
  const fields = ALL.map((field) => ({ field, order: r.next() })).sort((a, b) => a.order - b.order).map((f) => f.field);
  const definition = [0x40, 0, big ? 1 : 0, ...(big ? [0, 20] : [20, 0]), fields.length, ...fields.flatMap((f) => FIELDS[f].slice(0, 3))];
  const parts = [Buffer.from(definition)];
  const records: Record<Field, number>[] = [];
  let timestamp = START_S;
  let distance = 0;
  for (let left = r.int(1, 120); left > 0; left--) {
    timestamp += r.chance(0.95) ? 1 : r.pick([0, 2, 40, 600, -1, -5, -600]);
    distance += r.int(0, 1500);
    const record: Record<Field, number> = {
      altitude: r.int(2400, 4000),
      hr: r.chance(0.1) ? 0 : r.int(50, 190),
      cadence: r.int(0, 120),
      distance,
      power: r.int(0, 900),
      timestamp,
    };
    for (const f of ALL) if (f !== "timestamp" && r.chance(0.03)) record[f] = FIELDS[f][3];
    records.push(record);
    parts.push(Buffer.from([0]));
    for (const f of fields) {
      const bytes = Buffer.alloc(FIELDS[f][1]);
      if (big) bytes.writeUIntBE(record[f], 0, bytes.length);
      else bytes.writeUIntLE(record[f], 0, bytes.length);
      parts.push(bytes);
    }
  }
  const data = Buffer.concat(parts);
  const recording = r.chance(0.5);
  const header = Buffer.alloc(14);
  header.set([14, 0x20]);
  header.writeUInt16LE(2132, 2);
  header.writeUInt32LE(recording ? 0 : data.length, 4);
  header.write(".FIT", 8, "ascii");
  return { file: Buffer.concat([header, data, Buffer.alloc(recording ? 0 : 2)]), records };
}

const badNumbers = (value: unknown): number[] =>
  typeof value === "number"
    ? Number.isFinite(value) ? [] : [value]
    : value && typeof value === "object" ? Object.values(value).flatMap(badNumbers) : [];

/** What the app does next with a ride: none of it may throw, or make up a number. */
function useRide(startMs: number | undefined, samples: Sample[]) {
  expect(badNumbers([startMs ?? 0, samples])).toEqual([]);
  expect(samples.filter((s) => s.t < 0 || s.power < 0 || (s.hr !== undefined && s.hr <= 0))).toEqual([]);
  expect(badNumbers(rideStatsFromSamples(samples, startMs ?? 0))).toEqual([]);
  if (startMs !== undefined) expect(badNumbers(progressFromSamples(startMs, samples))).toEqual([]);
}

describe("ride files nobody wrote by hand", () => {
  it.each([true, false])("cut anywhere, gives its whole records and nothing else (still recording: %s)", async (recording) => {
    const points = Array.from({ length: 5 }, (_, i) => ({ atS: START_S + FIT_EPOCH_S + i, distanceM: 1000 + i * 700.55, power: 300 + i }));
    const file = fitFile(points, recording);
    const all = (await parseFitDetailed(file)).samples;
    expect(all).toHaveLength(points.length);
    for (let length = 14; length < file.length; length++) {
      const read = await parseFitDetailed(file.subarray(0, length)).catch(() => undefined);
      const samples = read?.samples ?? [];
      expect(samples, `cut at ${length}`).toEqual(all.slice(0, samples.length));
    }
  });

  it("gives back what each record says, whatever the order of the fields and the clock", async () => {
    await forSeeds(200, async (r) => {
      const { file, records } = oddRide(r);
      const { startMs, samples } = await parseFitDetailed(file);
      useRide(startMs, samples);
      const firstS = Math.min(...records.map((x) => x.timestamp));
      expect(startMs).toBe((firstS + FIT_EPOCH_S) * 1000);
      const known = (x: Record<Field, number>, f: Field) => (x[f] === FIELDS[f][3] ? undefined : x[f]);
      expect(samples.map(({ t, power, hr, cadence }) => ({ t, power, hr, cadence }))).toEqual(
        records
          .filter((x) => known(x, "power") !== undefined)
          .map((x) => ({ t: x.timestamp - firstS, power: x.power, hr: known(x, "hr") || undefined, cadence: known(x, "cadence") })),
      );
    });
  });

  it("damaged, is refused or read without a made-up number", async () => {
    await forSeeds(400, async (r) => {
      const read = await parseFitDetailed(Buffer.from(r.damageBytes(oddRide(r).file))).catch((error: unknown) => {
        expect(error).toBeInstanceOf(Error);
        return undefined;
      });
      if (read) useRide(read.startMs, read.samples);
    });
  });
});
