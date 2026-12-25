import { describe, expect, it } from "vitest";
import { RecordingFit } from "../app/main/recordingFit";
import { isRecordingFit, parseFitDetailed } from "../src/history/fit";
import { fitFile } from "./fixtures/fitFile";
import { forSeeds, type Random } from "./fixtures/random";

const start = Date.UTC(2026, 11, 6, 9, 8, 42) / 1000;
const points = [0, 1, 2, 3].map((i) => ({ atS: start + i, distanceM: 1000 + 10 * i, power: 200 + i }));

describe("ride file still being recorded", () => {
  it("is recognized from its header (data size not filled in yet)", () => {
    expect(isRecordingFit(fitFile(points, true))).toBe(true);
    expect(isRecordingFit(fitFile(points, false))).toBe(false);
    expect(isRecordingFit(Buffer.from("not a fit file"))).toBe(false);
  });

  it("is read up to its last record, like a saved ride", async () => {
    const saved = await parseFitDetailed(fitFile(points, false));
    const recording = await parseFitDetailed(fitFile(points, true));
    expect(recording.startMs).toBe(start * 1000);
    expect(recording.samples).toEqual(saved.samples);
    expect(recording.samples.at(-1)).toMatchObject({ t: 3, distanceM: 1030, power: 203 });
  });
});

describe("ride file read each time the game has added to it", () => {
  const START_S = start - 631_065_600;
  type Field = readonly [number: number, size: number, type: number];
  /** Time, position, distance, speed, power, altitude written in two ways, heart rate, cadence, and a field nobody knows. */
  const FIELDS: readonly Field[] = [
    [253, 4, 0x86], [0, 4, 0x85], [5, 4, 0x86], [6, 2, 0x84], [7, 2, 0x84], [2, 2, 0x84], [78, 4, 0x86], [3, 1, 0x02], [4, 1, 0x02], [170, 3, 0x0d],
  ];
  /** What Zwift does not write, where a message depends on others or the file cannot be read. */
  const ODD = [
    "times counted from the one before", "power in a developer field", "reserved bit", "bad header", "message never defined", "other byte order",
    "other type of time", "records without a time", "stray times", "a first record dated after the next", "zeros at the end",
  ] as const;

  /** A made-up ride being recorded: records defined again on the way, other messages between them, holes, a clock set back a little. */
  function ride(r: Random, odd?: (typeof ODD)[number]): { file: Buffer; ends: number[] } {
    const header = Buffer.from(fitFile([], true).subarray(0, 14));
    const parts = [r.chance(0.8) ? header : Buffer.concat([Buffer.from([12]), header.subarray(1, 12)])];
    const now = (what: (typeof ODD)[number], share = 0.1) => odd === what && r.chance(share);
    const kinds = new Map<number, { fields: Field[]; big: boolean }>();
    const define = (kind: number, global: number) => {
      const fields = FIELDS.filter(([number]) => (number === 253 ? !now("records without a time", 0.3) : r.chance(0.7)))
        .map((f): [number, Field] => [r.next(), now("other type of time", 0.5) && f[0] === 253 ? r.pick<Field>([[253, 4, 0x85], [253, 2, 0x84], [253, 8, 0x86]]) : f])
        .sort((a, b) => a[0] - b[0]).map(([, f]) => f);
      const big = now("other byte order", 0.5);
      const developer = now("power in a developer field", 0.7);
      const bits = 0x40 | (developer ? 0x20 : 0) | (now("reserved bit", 0.5) ? 0x10 : 0);
      parts.push(Buffer.from([bits | kind, 0, big ? 1 : 0, ...(big ? [global >> 8, global & 0xff] : [global & 0xff, global >> 8]), fields.length, ...fields.flat(), ...(developer ? [1, 0, 2, 0] : [])]));
      kinds.set(kind, { big, fields: developer ? [...fields, [7, 2, 0x84]] : fields });
    };
    if (odd === "power in a developer field") {
      parts.push(Buffer.from([0x45, 0, 0, 206, 0, 4, 0, 1, 0x02, 1, 1, 0x02, 2, 1, 0x02, 3, 6, 0x07]), Buffer.from([0x05, 0, 0, 0x84, ...Buffer.from("power\0")]));
    }
    define(0, 20);
    let t = START_S;
    let distance = 0;
    for (let left = r.int(3, 70); left > 0; left--) {
      if (r.chance(0.08)) define(r.int(0, 3), r.pick([20, 20, 20, 0, 19, 21, 23, 0xff00]));
      const kind = r.chance(0.8) ? 0 : r.pick([...kinds.keys()]);
      const { fields, big } = kinds.get(kind) as { fields: Field[]; big: boolean };
      t += r.chance(0.95) ? 1 : r.pick([0, 2, 40, 600, -1, -5]);
      distance += r.int(0, 1500);
      const atS = now("stray times") ? r.pick([60, t + 86_300, t + 200_000]) : now("a first record dated after the next") ? START_S - r.int(1, 3000) : now("records without a time") ? 0xffffffff : t;
      const values: Record<number, number> = { 253: atS, 5: distance, 6: r.int(0, 15_000), 7: r.int(0, 900), 2: r.int(2400, 4000), 78: r.int(2400, 4000), 3: r.int(0, 190), 4: r.int(0, 120) };
      const compressed = now("times counted from the one before", 0.3);
      const bits = compressed ? 0x80 | (kind << 5) | r.pick([0, 16, r.int(0, 31)]) : kind | (now("reserved bit") ? 0x10 : 0) | (now("bad header", 0.03) ? 0x20 : 0);
      parts.push(Buffer.concat([
        Buffer.from([now("message never defined", 0.03) ? 0x0f : bits]),
        // A compressed header holds the time: the field, when first, is not written.
        ...fields.slice(compressed && fields[0]?.[0] === 253 ? 1 : 0).map(([number, size]) => {
          const bytes = Buffer.alloc(size);
          const length = Math.min(size, 4);
          const value = (number !== 253 && r.chance(0.03) ? 0xffffffff : (values[number] ?? r.int(0, 0x7fffffff))) % 2 ** (8 * length);
          if (big) bytes.writeUIntBE(value, 0, length);
          else bytes.writeUIntLE(value, 0, length);
          return bytes;
        }),
      ]));
    }
    if (odd === "zeros at the end") parts.push(Buffer.alloc(r.int(1, 300)));
    const ends = parts.reduce<number[]>((all, part) => [...all, (all.at(-1) ?? 0) + part.length], []);
    return { file: Buffer.concat(parts), ends };
  }

  const changed = (r: Random, file: Buffer) => {
    const copy = Buffer.from(file);
    copy[r.int(14, file.length - 1)] = r.int(0, 255);
    return copy;
  };
  const saved = (file: Buffer) => {
    const copy = Buffer.concat([file, Buffer.alloc(2)]);
    copy.writeUInt32LE(file.length - file.readUInt8(0), 4);
    return copy;
  };
  const outcome = (read: Promise<unknown>) => read.catch((error: unknown) => String(error));

  it("gives what a reading of the whole file gives, wherever the game stopped and whatever happened to the file", async () => {
    await forSeeds(150, async (r) => {
      const reader = new RecordingFit();
      const rides = [ride(r, r.chance(0.6) ? r.pick(ODD) : undefined), ride(r)] as const;
      let { file, ends } = rides[0];
      let length = 0;
      for (let step = 0; step < 10; step++) {
        if (r.chance(0.12)) file = r.pick([() => changed(r, file), () => saved(file), () => ({ ends } = rides[1]) && rides[1].file, () => ({ ends } = rides[0]) && rides[0].file])();
        // Mostly some messages further, a few bytes before the end of one; sometimes back; the end at last.
        const later = ends.filter((end) => end > length).slice(0, 20);
        const end = step < 7 && later.length ? r.pick(later) : file.length;
        length = r.chance(0.08) ? r.int(12, file.length) : end - (r.chance(0.6) ? r.int(1, 12) : 0);
        const written = Buffer.from(file.subarray(0, length));
        expect(await outcome(reader.read(written)), `step ${step}`).toStrictEqual(await outcome(parseFitDetailed(written)));
      }
    });
  });

  it("does the same with a wrong time, also while its record is being written", async () => {
    const definition = Buffer.from([0x40, 0, 0, 20, 0, 3, 253, 4, 0x86, 7, 2, 0x84, 5, 4, 0x86]);
    const record = (atS: number, i: number) => {
      const bytes = Buffer.alloc(11);
      bytes.writeUInt32LE(atS, 1);
      bytes.writeUInt16LE(200 + i, 5);
      bytes.writeUInt32LE(1000 * i, 7);
      return bytes;
    };
    for (const wrong of [60, START_S - 100, START_S + 200_000, 0xffffffff]) {
      const before = Buffer.concat([fitFile([], true).subarray(0, 14), definition, ...[0, 1, 2, 3].map((i) => record(START_S + i, i))]);
      const file = Buffer.concat([before, record(wrong, 4), record(START_S + 5, 5)]);
      const reader = new RecordingFit();
      for (let length = before.length; length <= file.length; length++) {
        const written = file.subarray(0, length);
        expect(await reader.read(written), `${wrong} cut at ${length}`).toStrictEqual(await parseFitDetailed(written));
      }
    }
  });
});
