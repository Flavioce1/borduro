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
const DAY_MS = 86_400_000;

/**
 * Reads positions from the log. Lines carry only the time of day: they are dated on the day of `nowMs`,
 * and a time in the future belongs to the previous day (ride started before midnight).
 */
export function parseLogPositions(content: string, nowMs: number): PositionPoint[] {
  const today = new Date(nowMs);
  today.setHours(0, 0, 0, 0);
  const points: PositionPoint[] = [];
  for (const m of content.matchAll(FPS_LINE)) {
    let atMs = today.getTime() + ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000;
    if (atMs > nowMs + 60_000) atMs -= DAY_MS;
    points.push({ atMs, x: Number(m[4]), y: Number(m[5]), z: Number(m[6]) });
  }
  return points;
}
