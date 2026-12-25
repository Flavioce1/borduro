import { describe, expect, it } from "vitest";
import { estimateRemaining, progressFromSamples } from "../src/race/gameProgress";
import type { Sample } from "../src/types";

/** 10 minutes at 36 km/h (10 m/s): 6000 m covered. */
function ride(): Sample[] {
  const out: Sample[] = [];
  for (let t = 0; t <= 600; t++) out.push({ t, power: 250, distanceM: t * 10 });
  return out;
}

describe("progressFromSamples", () => {
  it("returns the distance, the recent average speed and the last power", () => {
    const p = progressFromSamples(1_000_000, ride(), 1_598_000);
    expect(p).toEqual({
      fileRecords: [{ atMs: 1_599_000, power: 250 }, { atMs: 1_600_000, power: 250 }],
      distanceM: 6000,
      speedKmh: 36,
      trendSpeedKmh: 36,
      lastSampleMs: 1_000_000 + 600_000,
      rideStartMs: 1_000_000,
      movingSinceMs: 1_000_000,
      lastPowerW: 250,
      fileSampleMs: 1_000_000 + 600_000,
    });
  });
  it("uses the recorded speed even at a stop and falls back for invalid speeds", () => {
    const samples = ride();
    const last = samples.at(-1)!;
    last.speedKmh = 0;
    expect(progressFromSamples(0, samples)).toMatchObject({ speedKmh: 0, trendSpeedKmh: 36 });
    last.speedKmh = Number.NaN;
    expect(progressFromSamples(0, samples)?.speedKmh).toBe(36);
  });

  it("separates recent speed (30 s) from the trend (5 min)", () => {
    // 9 minutes at 36 km/h, then stopped for 1 minute (missed descent, crash...)
    const samples: Sample[] = [];
    for (let t = 0; t <= 600; t++) samples.push({ t, power: 0, distanceM: Math.min(t, 540) * 10 });
    const p = progressFromSamples(0, samples);
    expect(p?.speedKmh).toBe(0);
    expect(p?.trendSpeedKmh).toBeCloseTo(28.8); // 2400 m in 300 s
  });

  it("tells when the rider set off, after a wait in the start pen", () => {
    const pen: Sample[] = Array.from({ length: 60 }, (_, t) => ({ t, power: 0, distanceM: 0 }));
    expect(progressFromSamples(1_000_000, pen)?.movingSinceMs).toBeUndefined();
    const samples = [...pen, ...ride().map((s) => ({ ...s, t: s.t + 60 }))];
    // The first record of the ride is still at 0 m, a second before the first metres.
    expect(progressFromSamples(1_000_000, samples)?.movingSinceMs).toBe(1_060_000);
  });

  it("returns undefined when the file has no distance", () => {
    expect(progressFromSamples(0, [{ t: 0, power: 200 }])).toBeUndefined();
  });
});

describe("estimateRemaining", () => {
  const progress = { distanceM: 6000, speedKmh: 36, trendSpeedKmh: 36, lastSampleMs: 100_000 };

  it("subtracts the distance covered since the start and compensates for file lag", () => {
    // race started at 1000 m; file 20 s behind at 10 m/s = 200 m more
    const r = estimateRemaining(20_000, 1000, progress, 120_000);
    expect(r).toEqual({ remainingM: 20_000 - (5000 + 200), lagS: 20 });
  });

  it("never goes below zero", () => {
    expect(estimateRemaining(3000, 0, progress, 100_000)?.remainingM).toBe(0);
  });

  it("rejects a file that is too old rather than making up a value", () => {
    expect(estimateRemaining(20_000, 0, progress, 100_000 + 91_000)).toBeUndefined();
  });
});
