import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveDistance } from "../src/race/liveDistance";
import { parseLogPositions } from "../src/race/zwiftOdometer";

const NOW = new Date(2026, 11, 6, 10, 30, 0).getTime();
const at = (h: number, m: number, s: number) => new Date(2026, 11, 6, h, m, s).getTime();

describe("parseLogPositions", () => {
  it("reads the time and position from FPS lines and ignores the rest", () => {
    const log = [
      "[10:26:10] [Route] Hit checkpoint 50 out of 285 on route: \"  Tair Dringfa Fechan\"",
      "[10:26:10] FPS 162.16, -301810, 26262, 196736",
      "[10:26:16] [INFO] Auxiliary Controller attempting to connect",
      "[10:26:18] FPS 165.75, -304634, 26517, 194522",
    ].join("\n");
    expect(parseLogPositions(log, NOW)).toEqual([
      { atMs: at(10, 26, 10), x: -301810, y: 26262, z: 196736 },
      { atMs: at(10, 26, 18), x: -304634, y: 26517, z: 194522 },
    ]);
  });

  it("keeps positions across the change from one to two hour digits", () => {
    const log = "[9:59:58] FPS 60, 100, 0, 0\r\n[10:00:06] FPS 60, 200, 0, 0";
    expect(parseLogPositions(log, NOW).map((p) => p.atMs)).toEqual([at(9, 59, 58), at(10, 0, 6)]);
  });

  it("reads coordinates padded with spaces (Zwift aligns the columns)", () => {
    // These lines were skipped before, which left gaps of several minutes in the live distance.
    const log = "[10:23:47] FPS 163.04, -120906,  9846, 22648\n[10:24:27] FPS 159.57,  -79930,  9381, 26941";
    expect(parseLogPositions(log, NOW)).toEqual([
      { atMs: at(10, 23, 47), x: -120906, y: 9846, z: 22648 },
      { atMs: at(10, 24, 27), x: -79930, y: 9381, z: 26941 },
    ]);
  });

  it("starts lines at line breaks only", () => {
    const log = "[10:26:10] Chat: 1234 (world): \u2028[10:26:11] FPS 60, 1, 2, 3\n[10:26:18] FPS 60, 4, 5, 6";
    expect(parseLogPositions(log, NOW)).toEqual([{ atMs: at(10, 26, 18), x: 4, y: 5, z: 6 }]);
  });

  it("dates a future time to the previous day (ride started before midnight)", () => {
    const [point] = parseLogPositions("[23:59:50] FPS 60.0, 0, 0, 0", new Date(2026, 11, 7, 0, 0, 10).getTime());
    expect(point?.atMs).toBe(new Date(2026, 11, 6, 23, 59, 50).getTime());
  });
});

describe("parseLogPositions on DST days (Europe/Paris)", () => {
  beforeEach(() => {
    vi.stubEnv("TZ", "Europe/Paris");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const cases = [
    { label: "spring forward (2026-03-29)", y: 2026, m: 2, d: 29 },
    { label: "autumn fall-back (2026-10-25)", y: 2026, m: 9, d: 25 },
    { label: "ordinary day (2026-06-15)", y: 2026, m: 5, d: 15 },
  ];

  for (const { label, y, m, d } of cases) {
    it(`keeps positions usable by LiveDistance after 02:00 on ${label}`, () => {
      const log = [
        "[09:59:55] FPS 60, 0, 0, 0",
        "[10:00:05] FPS 60, 10000, 0, 0",
        "[10:00:15] FPS 60, 20000, 0, 0",
      ].join("\n");
      const nowMs = new Date(y, m, d, 10, 0, 15).getTime();
      const positions = parseLogPositions(log, nowMs);
      expect(positions.map((p) => p.atMs)).toEqual([
        new Date(y, m, d, 9, 59, 55).getTime(),
        new Date(y, m, d, 10, 0, 5).getTime(),
        new Date(y, m, d, 10, 0, 15).getTime(),
      ]);

      const live = new LiveDistance();
      live.onFit({
        distanceM: 5000,
        speedKmh: 0,
        trendSpeedKmh: 0,
        lastSampleMs: new Date(y, m, d, 10, 0, 0).getTime(),
      });
      for (const p of positions) live.onPosition(p);
      const est = live.estimate(nowMs);
      expect(est?.estimated).toBe(false);
      // 15 s from 10:00:00 to 10:00:15 at 10 m/s (10000 cm / 10 s).
      expect(est?.distanceM).toBeCloseTo(5150, 3);
    });
  }

  it("steps back one calendar day across midnight into spring forward day", () => {
    const [point] = parseLogPositions("[23:59:50] FPS 60, 0, 0, 0", new Date(2026, 2, 29, 0, 0, 10).getTime());
    expect(point?.atMs).toBe(new Date(2026, 2, 28, 23, 59, 50).getTime());
  });

  it("steps back one calendar day across midnight into autumn fall-back day", () => {
    const [point] = parseLogPositions("[23:59:50] FPS 60, 0, 0, 0", new Date(2026, 9, 25, 0, 0, 10).getTime());
    expect(point?.atMs).toBe(new Date(2026, 9, 24, 23, 59, 50).getTime());
  });
});
