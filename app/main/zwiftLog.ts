import fs from "node:fs";
import path from "node:path";
import { parseLogPositions, type PositionPoint } from "../../src/race/zwiftOdometer";

export interface ZwiftLogRoute {
  /** Distance totale du parcours (parcours + lead-in), en metres. */
  totalDistanceM: number;
  /** Distance du parcours hors lead-in, en metres. */
  routeDistanceM: number;
  /** Distance du lead-in, en metres. */
  leadinM: number;
  /** Denivele positif estime, en metres. */
  ascentM: number;
  /** Horodatage de derniere modification du fichier Log.txt (ms). */
  logMtimeMs: number;
}

const ROUTE_STATS_RE =
  /\[Route\]\s+Route stats:\s+([\d.]+)cm\s+long\s+with\s+([\d.]+)cm\s+leadin\s+and\s+([\d.]+)cm\s+ascent/g;

/** Parse la derniere ligne "Route stats" d'un fichier Log.txt de Zwift. */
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

/** Chemin standard de Log.txt a partir du dossier Activities (Documents/Zwift/Logs/Log.txt). */
export function zwiftLogPath(activitiesDir: string): string {
  return path.join(path.dirname(activitiesDir), "Logs", "Log.txt");
}

/**
 * Lit en lecture seule la distance du parcours en cours dans Documents/Zwift/Logs/Log.txt.
 * Ignore le fichier s'il n'a pas ete modifie recemment (> 2 h).
 */
export function watchZwiftLog(
  activitiesDir: string,
  onRoute: (route: ZwiftLogRoute | undefined) => void,
  onPositions?: (positions: PositionPoint[]) => void,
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
