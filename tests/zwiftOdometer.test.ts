import { describe, expect, it } from "vitest";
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

  it("dates a future time to the previous day (ride started before midnight)", () => {
    const [point] = parseLogPositions("[23:59:50] FPS 60.0, 0, 0, 0", new Date(2026, 11, 7, 0, 0, 10).getTime());
    expect(point?.atMs).toBe(new Date(2026, 11, 6, 23, 59, 50).getTime());
  });
});
