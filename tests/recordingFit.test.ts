import { describe, expect, it } from "vitest";
import { isRecordingFit, parseFitDetailed } from "../src/history/fit";
import { fitFile } from "./fixtures/fitFile";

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
