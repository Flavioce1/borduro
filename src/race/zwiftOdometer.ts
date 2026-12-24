/**
 * Rider positions from Zwift/Logs/Log.txt (in Documents, or %LOCALAPPDATA% on recent Windows installs).
 *
 * Zwift only writes its ride file (inProgressActivity.fit) about every 10 minutes,
 * but roughly every 8 seconds it logs a line to Log.txt,
 * "[HH:MM:SS] FPS <frames/s>, <x>, <y>, <z>", with the rider's position in centimeters.
 * Numbers are padded with spaces to a fixed width ("-120906,  9846"). LiveDistance turns
 * these positions into a live distance between two file writes.
 */

export interface PositionPoint {
  /** Absolute time of the line (ms). */
  atMs: number;
  /** Position in the game world, in centimeters. */
  x: number;
  y: number;
  z: number;
}

const FPS_LINE = /^\[(\d{1,2}):(\d{2}):(\d{2})\] FPS [\d.]+,\s*(-?\d+),\s*(-?\d+),\s*(-?\d+)/gm;

/** Local timestamp (ms) for a calendar date and wall-clock time, following daylight-saving transitions. */
export function localClockMs(year: number, monthIndex: number, day: number, h: number, min: number, s: number): number {
  return new Date(year, monthIndex, day, h, min, s).getTime();
}

/** Lines can be a few seconds out of order. */
const LINE_ORDER_MS = 60_000;

/**
 * Reads positions from the log. Lines carry only the time of day, so they are dated from the last one, on the day of
 * `nowMs`, back to the first: a line later in the day than the one after it was written the day before (a ride started
 * before midnight, a game left open since yesterday).
 */
export function parseLogPositions(content: string, nowMs: number): PositionPoint[] {
  const today = new Date(nowMs);
  const y = today.getFullYear();
  const m = today.getMonth();
  const d = today.getDate();
  const points: PositionPoint[] = [];
  let daysAgo = 0;
  let nextMs = nowMs;
  for (const match of [...content.matchAll(FPS_LINE)].reverse()) {
    const at = () => localClockMs(y, m, d - daysAgo, Number(match[1]), Number(match[2]), Number(match[3]));
    if (at() > nextMs + LINE_ORDER_MS) daysAgo += 1;
    nextMs = at();
    points.push({ atMs: nextMs, x: Number(match[4]), y: Number(match[5]), z: Number(match[6]) });
  }
  return points.reverse();
}
