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

/**
 * Start of a line of the log. The game also logs words it did not write, such as other riders' messages: they must
 * not pass for lines of its own. `^` would accept them after the rarer line separators a message may hold.
 */
const LINE_START = String.raw`(?<![^\n])`;

/** Start of a line where the game itself speaks: "[hh:mm:ss] INFO LEVEL: [Route] " or "[hh:mm:ss] [Route] ". */
export const gameLine = (tag: string): string => String.raw`${LINE_START}\[[\d:]+\] (?:[A-Z]+ LEVEL: )?\[${tag}\][ \t]+`;

const FPS_LINE = new RegExp(String.raw`${LINE_START}\[(\d{1,2}):(\d{2}):(\d{2})\] FPS [\d.]+,\s*(-?\d+),\s*(-?\d+),\s*(-?\d+)`, "g");

/** Local timestamp (ms) for a calendar date and wall-clock time, following daylight-saving transitions. */
export function localClockMs(year: number, monthIndex: number, day: number, h: number, min: number, s: number): number {
  return new Date(year, monthIndex, day, h, min, s).getTime();
}

/**
 * Reads positions from the log. Lines carry only the time of day: they are dated on the day of `nowMs`,
 * and a time in the future belongs to the previous day (ride started before midnight).
 */
export function parseLogPositions(content: string, nowMs: number): PositionPoint[] {
  const today = new Date(nowMs);
  const y = today.getFullYear();
  const m = today.getMonth();
  const d = today.getDate();
  const points: PositionPoint[] = [];
  for (const match of content.matchAll(FPS_LINE)) {
    const h = Number(match[1]);
    const min = Number(match[2]);
    const s = Number(match[3]);
    let atMs = localClockMs(y, m, d, h, min, s);
    if (atMs > nowMs + 60_000) atMs = localClockMs(y, m, d - 1, h, min, s);
    points.push({ atMs, x: Number(match[4]), y: Number(match[5]), z: Number(match[6]) });
  }
  return points;
}
