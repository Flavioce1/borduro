import { describe, expect, it } from "vitest";
import { isRecordingFit, parseFitDetailed } from "../src/history/fit";

const FIT_EPOCH_S = 631_065_600; // 1989-12-31T00:00:00Z

/** Minimal FIT file with one "record" message per second (timestamp, distance, power). */
function fitFile(points: { atS: number; distanceM: number; power: number }[], recording: boolean): Buffer {
  const definition = Buffer.from([0x40, 0, 0, 20, 0, 3, 253, 4, 0x86, 5, 4, 0x86, 7, 2, 0x84]);
  const records = points.map((p) => {
    const b = Buffer.alloc(11);
    b.writeUInt8(0x00, 0);
    b.writeUInt32LE(p.atS - FIT_EPOCH_S, 1);
    b.writeUInt32LE(Math.round(p.distanceM * 100), 5);
    b.writeUInt16LE(p.power, 9);
    return b;
  });
  const data = Buffer.concat([definition, ...records]);
  const header = Buffer.alloc(14);
  header.writeUInt8(14, 0);
  header.writeUInt8(0x20, 1);
  header.writeUInt16LE(2132, 2);
  header.writeUInt32LE(recording ? 0 : data.length, 4); // Zwift leaves 0 until the ride is saved
  header.write(".FIT", 8, "ascii");
  return Buffer.concat([header, data, recording ? Buffer.alloc(0) : Buffer.alloc(2)]);
}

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
