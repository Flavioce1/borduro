import type { RouteKey } from "./course";
import { gameLine, localClockMs } from "./zwiftOdometer";

/**
 * The routes named in a Zwift Log.txt, with the time each was set, so that each saved ride can be told which route
 * it was ridden on. Observed in the logs of game version 1.126 (December 2026):
 *
 *   [hh:mm:ss] Log Time: hh:mm:ss yyyy-mm-dd
 *   [hh:mm:ss] INFO LEVEL: [Route] Setting Route:   <route name>
 *   [hh:mm:ss] INFO LEVEL: [Route] RouteComputer route-set routeHash=<n> worldId=<n> route=  <route name>
 *   [hh:mm:ss] INFO LEVEL: [Route] Route stats: <length>cm long with <lead-in>cm leadin and <ascent>cm ascent
 *
 * An event repeats the stats line with its own lead-in; the last one wins. Lines carry the time of day only: the date
 * comes from the "Log Time" header, and a time earlier than the previous one by more than 12 hours is the next day.
 * Times are local, like the activity file names (yyyy-mm-dd-hh-mm-ss.fit).
 *
 * While the route is ridden, the game also logs its own progress along it (same game version):
 *
 *   [hh:mm:ss] INFO LEVEL: [Route] RouteProgressInfo() Found hit checkpoint 0 while moving, road ID <n> ...
 *   [hh:mm:ss] INFO LEVEL: [Route] RouteProgressInfo() Found Start Position on Route:   <route name>, <n>
 *   [hh:mm:ss] INFO LEVEL: [Route] RouteProgressInfo() Completed Leadin:   <route name>, <n>
 *   [hh:mm:ss] [Route] Hit checkpoint <k> out of <N> on route: "  <route name>"
 *   [hh:mm:ss] INFO LEVEL: [Route] Route complete (checkpoints hit: 1.00%)
 *   [hh:mm:ss] INFO LEVEL: [Route] RouteProgressInfo() Crossed finish line,   <route name>
 *
 * Checkpoint 1 is hit where the lead-in ends; "Route complete" comes with checkpoint N, once per lap of a loop. The
 * checkpoints are not evenly spaced along the road (see routeFinish.ts).
 */

export interface RouteEvent extends RouteKey {
  /** Local time the route was set (ms, as `new Date(y, m, d, h, mi, s)` gives it). */
  atMs: number;
  routeHash?: number;
  ascentM?: number;
}

export type RouteProgressKind = "checkpoint0" | "start" | "leadin" | "checkpoint" | "complete" | "finish";

/** The game's own progress along the route set, as logged while riding it. */
export interface RouteProgressEvent {
  atMs: number;
  kind: RouteProgressKind;
  /** checkpoint: the checkpoint hit and how many the route has. */
  k?: number;
  n?: number;
  /** The route named on the line, when it names one. */
  name?: string;
}

export interface RouteLog {
  /** First and last time written in the log. */
  startMs: number;
  endMs: number;
  /** Routes set, with their stats (events without a stats line are left out). */
  events: RouteEvent[];
  /** Progress along the routes, in the order logged. */
  progress: RouteProgressEvent[];
}

const HEADER = /Log Time:\s*(\d{1,2}):(\d{2}):(\d{2})\s+(\d{4})-(\d{2})-(\d{2})/;
const TIME = /^\[(\d{1,2}):(\d{2}):(\d{2})\]/;
const ROUTE_LINE = new RegExp(gameLine("Route"));
const SET = /\[Route\]\s+Setting Route:\s*(.*?)\s*$/;
const COMPUTER = /\[Route\]\s+RouteComputer route-set routeHash=(\d+)\s+worldId=(\d+)\s+route=\s*(.*?)\s*$/;
const STATS = /\[Route\]\s+Route stats:\s+([\d.]+)cm\s+long\s+with\s+([\d.]+)cm\s+leadin(?:\s+and|,)\s+([\d.]+)cm\s+ascent/;
const CHECKPOINT0 = /\[Route\]\s+RouteProgressInfo\(\)\s+Found hit checkpoint 0\b/;
const START = /\[Route\]\s+RouteProgressInfo\(\)\s+Found Start Position on Route:\s*(.*?),\s*\d+\s*$/;
const LEADIN = /\[Route\]\s+RouteProgressInfo\(\)\s+Completed Leadin:\s*(.*?),\s*\d+\s*$/;
const CHECKPOINT = /\[Route\]\s+Hit checkpoint (\d+) out of (\d+) on route:\s*"\s*(.*?)\s*"/;
const COMPLETE = /\[Route\]\s+Route complete\b/;
const FINISH = /\[Route\]\s+RouteProgressInfo\(\)\s+Crossed finish line,\s*(.*?)\s*$/;
const HALF_DAY_MS = 12 * 3_600_000;

export function parseRouteLog(content: string): RouteLog | undefined {
  const header = content.match(HEADER);
  if (!header) return undefined;
  const [, , , , y, mo, d] = header.map(Number) as number[];
  let dayOffset = 0;
  let previousTod: number | undefined;
  let startMs: number | undefined;
  let endMs = localClockMs(y as number, (mo as number) - 1, d as number, 0, 0, 0);
  const events: RouteEvent[] = [];
  const progress: RouteProgressEvent[] = [];
  let pending: { atMs: number; name: string; worldId?: number; routeHash?: number } | undefined;
  for (const line of content.split(/\r?\n/)) {
    const time = line.match(TIME);
    if (!time) continue;
    const h = Number(time[1]);
    const mi = Number(time[2]);
    const s = Number(time[3]);
    const tod = ((h * 60 + mi) * 60 + s) * 1000;
    if (previousTod !== undefined && tod < previousTod - HALF_DAY_MS) dayOffset += 1;
    previousTod = tod;
    const atMs = localClockMs(y as number, (mo as number) - 1, (d as number) + dayOffset, h, mi, s);
    startMs ??= atMs;
    endMs = atMs;
    if (!ROUTE_LINE.test(line)) continue;
    const p = routeProgressOf(line, atMs);
    if (p) {
      progress.push(p);
      continue;
    }
    const computer = line.match(COMPUTER);
    if (computer) {
      pending = { atMs, name: computer[3] as string, worldId: Number(computer[2]), routeHash: Number(computer[1]) };
      continue;
    }
    const set = line.match(SET);
    if (set) {
      pending = { atMs, name: set[1] as string };
      continue;
    }
    const stats = line.match(STATS);
    if (stats && pending) {
      const routeM = Number(stats[1]) / 100;
      const leadinM = Number(stats[2]) / 100;
      const ascentM = Number(stats[3]) / 100;
      if (!(routeM > 0) || !Number.isFinite(leadinM)) continue;
      const event: RouteEvent = { ...pending, routeM, leadinM: Math.max(0, leadinM), ...(Number.isFinite(ascentM) && { ascentM }) };
      const last = events[events.length - 1];
      // The same route set again at the same moment (an event's own lead-in): the later stats replace the earlier.
      if (last && last.name === event.name && Math.abs(last.atMs - event.atMs) <= 10_000) events[events.length - 1] = event;
      else events.push(event);
    }
  }
  return startMs === undefined ? undefined : { startMs, endMs, events, progress };
}

function routeProgressOf(line: string, atMs: number): RouteProgressEvent | undefined {
  const checkpoint = line.match(CHECKPOINT);
  if (checkpoint) return { atMs, kind: "checkpoint", k: Number(checkpoint[1]), n: Number(checkpoint[2]), name: checkpoint[3] as string };
  if (CHECKPOINT0.test(line)) return { atMs, kind: "checkpoint0" };
  const start = line.match(START);
  if (start) return { atMs, kind: "start", name: (start[1] as string).trim() };
  const leadin = line.match(LEADIN);
  if (leadin) return { atMs, kind: "leadin", name: (leadin[1] as string).trim() };
  if (COMPLETE.test(line)) return { atMs, kind: "complete" };
  const finish = line.match(FINISH);
  if (finish) return { atMs, kind: "finish", name: (finish[1] as string).trim() };
  return undefined;
}

/**
 * The progress events of a ride on `route` (as routeOfRide gives it): from the start of the ride, by its file's name or
 * its first record, or from the route being set, to the end of the ride, stopping at another route set. Events naming
 * another route are left out. Ridden twice in a row, a route may have been set once only: the first ride's "Route
 * complete" says nothing of the second.
 */
export function progressOfRide(log: RouteLog, route: RouteEvent, startMs: number, endMs: number): RouteProgressEvent[] {
  const next = log.events.find((e) => e.atMs > route.atMs + 10_000 && e.name.trim() !== route.name.trim());
  const from = Math.max(startMs, route.atMs);
  const until = Math.min(endMs, next?.atMs ?? Infinity);
  const name = route.name.trim();
  return log.progress.filter((p) => p.atMs >= from && p.atMs <= until && (p.name === undefined || p.name === name));
}

/** Tolerance between the ride file's name time and the route being set, both written at the start of the ride. */
const START_TOLERANCE_MS = 90_000;
/** A different route set this long after the start means the ride is not on one route. */
const CHANGE_GRACE_MS = 60_000;

/**
 * The route a ride was ridden on, from the logs that cover it: the last route set before its start (as dated by its
 * file name), provided no other route was set during the ride. Undefined when no log covers it or the ride changed
 * route on the way.
 */
export function routeOfRide(logs: readonly RouteLog[], startMs: number, endMs: number): RouteEvent | undefined {
  const log = logOfRide(logs, startMs);
  if (!log) return undefined;
  const before = log.events.filter((e) => e.atMs <= startMs + START_TOLERANCE_MS);
  const route = before[before.length - 1];
  if (!route) return undefined;
  const changed = log.events.some(
    (e) => e.atMs > Math.max(route.atMs, startMs) + CHANGE_GRACE_MS && e.atMs < endMs - CHANGE_GRACE_MS && e.name.trim() !== route.name.trim(),
  );
  return changed ? undefined : { ...route, name: route.name.trim() };
}

/** The log that covers the start of a ride. */
export function logOfRide(logs: readonly RouteLog[], startMs: number): RouteLog | undefined {
  return logs.find((l) => l.startMs <= startMs + START_TOLERANCE_MS && l.endMs >= startMs);
}

/**
 * The route of a ride and the game's progress along it, from the logs that cover it. `progressEndMs`: end of the ride
 * by its file's own records, when known (the file name can be minutes earlier than the first record: an event's
 * warm-up before the start).
 */
export function rideOnLog(
  logs: readonly RouteLog[],
  startMs: number,
  endMs: number,
  progressEndMs = endMs,
): { route: RouteEvent; progress: RouteProgressEvent[] } | undefined {
  const log = logOfRide(logs, startMs);
  const route = log && routeOfRide([log], startMs, endMs);
  return log && route ? { route, progress: progressOfRide(log, route, startMs, Math.max(endMs, progressEndMs)) } : undefined;
}

/** Local start time from a Zwift activity file name such as 2026-03-14-21-55-30.fit. */
export function rideStartFromFileName(file: string): number | undefined {
  const m = file.match(/^(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})\.fit$/i);
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s] = m.map(Number) as number[];
  const ms = new Date(y as number, (mo as number) - 1, d as number, h as number, mi as number, s as number).getTime();
  return Number.isFinite(ms) ? ms : undefined;
}
