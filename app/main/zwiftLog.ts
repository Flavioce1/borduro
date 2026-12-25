import fs from "node:fs";
import path from "node:path";
import { gameLine, parseLogPositions, type PositionPoint } from "../../src/race/zwiftOdometer";
import { GAME_FILE_WAITS_MS, retryWhileHeld } from "./heldFile";
import { LogDigest } from "./logDigest";

export interface ZwiftLogRoute {
  /** Total route distance (route + lead-in), in meters. */
  totalDistanceM: number;
  /** Route distance excluding the lead-in, in meters. */
  routeDistanceM: number;
  /** Lead-in distance, in meters. */
  leadinM: number;
  /** Estimated elevation gain, in meters. */
  ascentM: number;
  /** Name of the route, as the game writes it. */
  name?: string;
  /** The rider is in the game's world, on a ride. */
  riding: boolean;
  /** On that ride and not moved yet: every position logged since it opened is the same. */
  atStart: boolean;
  /** Last modification time of Log.txt (ms). */
  logMtimeMs: number;
}

const ROUTE_STATS_RE = new RegExp(
  String.raw`${gameLine("Route")}Route stats:\s+([\d.]+)cm\s+long\s+with\s+([\d.]+)cm\s+leadin(?:\s+and|,)\s+([\d.]+)cm\s+ascent`,
  "g",
);

const ROUTE_NAME_RE = new RegExp(String.raw`${gameLine("Route")}Setting Route:([^\r\n]*)`, "g");
const GAME_STATE_RE = new RegExp(String.raw`${gameLine("GameState")}ZSF_\w+\s+->\s+(ZSF_\w+)`, "g");

const lastMatch = (content: string, re: RegExp): RegExpMatchArray | undefined => [...content.matchAll(re)].pop();

/**
 * Whether a ride is open, from the last state the game logged ("[GameState] ZSF_DROPIN_SCREEN -> ZSF_RIDE" when it
 * opens, "ZSF_RIDE -> ZSF_DROPIN_SCREEN" when it ends). The ride file holds nothing before the first pedal stroke.
 */
function rideState(content: string): { riding: boolean; atStart: boolean } {
  const state = lastMatch(content, GAME_STATE_RE);
  if (state?.[1] !== "ZSF_RIDE") return { riding: false, atStart: false };
  const positions = parseLogPositions(content.slice(state.index), Date.now());
  const first = positions[0];
  return { riding: true, atStart: first !== undefined && positions.every((p) => p.x === first.x && p.y === first.y && p.z === first.z) };
}

/** The rider went back to the menu: the last ride is over, whether the game saves it or not. */
export const rideClosed = (content: string): boolean => lastMatch(content, GAME_STATE_RE)?.[1] === "ZSF_DROPIN_SCREEN";

/** The game is on its menu and had no ride open yet: a ride under way before was cut short, not ended by the rider. */
export const gameJustOpened = (content: string): boolean =>
  rideClosed(content) && ![...content.matchAll(GAME_STATE_RE)].some(([states]) => states.includes("ZSF_RIDE"));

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
  // The name comes before the stats. A route just set has no stats yet: until they come, the route before it stands,
  // rather than a new name with the length of the old one.
  const name = lastMatch(content.slice(0, last.index), ROUTE_NAME_RE)?.[1]?.trim();
  return {
    ...(name && { name }),
    ...rideState(content),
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
 * `onContent` gets the lines of the log that matter (see logDigest.ts).
 */
export function watchZwiftLog(
  activitiesDir: string,
  onRoute: (route: ZwiftLogRoute | undefined) => void,
  onPositions?: (positions: PositionPoint[]) => void,
  onContent?: (content: string, mtimeMs: number) => void,
): () => void {
  const file = zwiftLogPath(activitiesDir);
  const log = new LogDigest(file);
  let lastMtimeMs = 0;
  let stopped = false;

  const read = async (mtimeMs: number) => {
    if (stopped || mtimeMs === lastMtimeMs) return;
    lastMtimeMs = mtimeMs;
    try {
      const content = await retryWhileHeld(() => log.read(), GAME_FILE_WAITS_MS);
      if (stopped) return;
      onRoute(parseZwiftLogRoute(content, mtimeMs));
      onPositions?.(parseLogPositions(content, Date.now()));
      onContent?.(content, mtimeMs);
    } catch (error) {
      // Windows may refuse a read as long as the game writes: what was known holds until the next one.
      if (!stopped && (error as NodeJS.ErrnoException).code === "ENOENT") onRoute(undefined);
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
