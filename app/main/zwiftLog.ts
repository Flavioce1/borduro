import fs from "node:fs";
import path from "node:path";
import { parseLogPositions, type PositionPoint } from "../../src/race/zwiftOdometer";

export interface ZwiftLogRoute {
  /** Total route distance (route + lead-in), in meters. */
  totalDistanceM: number;
  /** Route distance excluding the lead-in, in meters. */
  routeDistanceM: number;
  /** Lead-in distance, in meters. */
  leadinM: number;
  /** Estimated elevation gain, in meters. */
  ascentM: number;
  /** Last modification time of Log.txt (ms). */
  logMtimeMs: number;
}

const ROUTE_STATS_RE =
  /\[Route\]\s+Route stats:\s+([\d.]+)cm\s+long\s+with\s+([\d.]+)cm\s+leadin(?:\s+and|,)\s+([\d.]+)cm\s+ascent/g;

/** Parses the last "Route stats" line of a Zwift Log.txt file. */
export function parseZwiftLogRoute(content: string, logMtimeMs: number): ZwiftLogRoute | undefined {
  let last: RegExpExecArray | null = null;
  let match: RegExpExecArray | null;
  ROUTE_STATS_RE.lastIndex = 0;
  while ((match = ROUTE_STATS_RE.exec(content)) !== null) {
    last = match;
  }
  if (!last) return undefined;
  const routeM = Number(last[1]) / 100;
  const leadinM = Number(last[2]) / 100;
  const ascentM = Number(last[3]) / 100;
  if (!Number.isFinite(routeM) || routeM <= 0) return undefined;
  const safeLeadin = Number.isFinite(leadinM) && leadinM > 0 ? leadinM : 0;
  const safeAscent = Number.isFinite(ascentM) && ascentM >= 0 ? ascentM : 0;
  return {
    totalDistanceM: Math.round(routeM + safeLeadin),
    routeDistanceM: Math.round(routeM),
    leadinM: Math.round(safeLeadin),
    ascentM: Math.round(safeAscent),
    logMtimeMs,
  };
}

/** Standard Log.txt path, next to the Activities folder (Zwift/Logs/Log.txt, in Documents or %LOCALAPPDATA%). */
export function zwiftLogPath(activitiesDir: string): string {
  return path.join(path.dirname(activitiesDir), "Logs", "Log.txt");
}

/**
 * Reads the current route distance from Zwift/Logs/Log.txt (read-only).
 * Ignores the file if it has not been modified recently (> 2 h).
 */
export function watchZwiftLog(
  activitiesDir: string,
  onRoute: (route: ZwiftLogRoute | undefined) => void,
  onPositions?: (positions: PositionPoint[]) => void,
  onContent?: (content: string, mtimeMs: number) => void,
): () => void {
  const file = zwiftLogPath(activitiesDir);
  let lastMtimeMs = 0;
  let stopped = false;

  const read = async (mtimeMs: number) => {
    if (stopped || mtimeMs === lastMtimeMs) return;
    lastMtimeMs = mtimeMs;
    try {
      const content = await fs.promises.readFile(file, "utf8");
      if (stopped) return;
      onRoute(parseZwiftLogRoute(content, mtimeMs));
      onPositions?.(parseLogPositions(content, Date.now()));
      onContent?.(content, mtimeMs);
    } catch {
      if (!stopped) onRoute(undefined);
    }
  };

  const onChange = (curr: fs.Stats) => {
    if (!stopped && curr.mtimeMs > 0) void read(curr.mtimeMs);
  };
  fs.watchFile(file, { interval: 2000 }, onChange);
  fs.promises.stat(file).then(onChange, () => undefined);
  return () => {
    stopped = true;
    fs.unwatchFile(file, onChange);
  };
}
