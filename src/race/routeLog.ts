import type { RouteKey } from "./course";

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
 */

export interface RouteEvent extends RouteKey {
  /** Local time the route was set (ms, as `new Date(y, m, d, h, mi, s)` gives it). */
  atMs: number;
  routeHash?: number;
  ascentM?: number;
}

export interface RouteLog {
  /** First and last time written in the log. */
  startMs: number;
  endMs: number;
  /** Routes set, with their stats (events without a stats line are left out). */
  events: RouteEvent[];
}

const HEADER = /Log Time:\s*(\d{1,2}):(\d{2}):(\d{2})\s+(\d{4})-(\d{2})-(\d{2})/;
const TIME = /^\[(\d{1,2}):(\d{2}):(\d{2})\]/;
const SET = /\[Route\]\s+Setting Route:\s*(.*?)\s*$/;
const COMPUTER = /\[Route\]\s+RouteComputer route-set routeHash=(\d+)\s+worldId=(\d+)\s+route=\s*(.*?)\s*$/;
const STATS = /\[Route\]\s+Route stats:\s+([\d.]+)cm\s+long\s+with\s+([\d.]+)cm\s+leadin(?:\s+and|,)\s+([\d.]+)cm\s+ascent/;
const HALF_DAY_MS = 12 * 3_600_000;
const DAY_MS = 24 * 3_600_000;

export function parseRouteLog(content: string): RouteLog | undefined {
  const header = content.match(HEADER);
  if (!header) return undefined;
  const [, , , , y, mo, d] = header.map(Number) as number[];
  const day0 = new Date(y as number, (mo as number) - 1, d as number).getTime();
  let dayOffset = 0;
  let previousTod: number | undefined;
  let startMs: number | undefined;
  let endMs = day0;
  const events: RouteEvent[] = [];
  let pending: { atMs: number; name: string; worldId?: number; routeHash?: number } | undefined;
  for (const line of content.split(/\r?\n/)) {
    const time = line.match(TIME);
    if (!time) continue;
    const tod = ((Number(time[1]) * 60 + Number(time[2])) * 60 + Number(time[3])) * 1000;
    if (previousTod !== undefined && tod < previousTod - HALF_DAY_MS) dayOffset += DAY_MS;
    previousTod = tod;
    // Midnight is crossed by the clock, not by daylight saving: a local date is rebuilt from the day and time.
    const base = new Date(day0 + dayOffset + HALF_DAY_MS);
    const atMs = new Date(base.getFullYear(), base.getMonth(), base.getDate()).getTime() + tod;
    startMs ??= atMs;
    endMs = atMs;
    if (!line.includes("[Route]")) continue;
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
  return startMs === undefined ? undefined : { startMs, endMs, events };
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
  const log = logs.find((l) => l.startMs <= startMs + START_TOLERANCE_MS && l.endMs >= startMs);
  if (!log) return undefined;
  const before = log.events.filter((e) => e.atMs <= startMs + START_TOLERANCE_MS);
  const route = before[before.length - 1];
  if (!route) return undefined;
  const changed = log.events.some(
    (e) => e.atMs > Math.max(route.atMs, startMs) + CHANGE_GRACE_MS && e.atMs < endMs - CHANGE_GRACE_MS && e.name.trim() !== route.name.trim(),
  );
  return changed ? undefined : { ...route, name: route.name.trim() };
}

/** Local start time from a Zwift activity file name such as 2026-03-14-21-55-30.fit. */
export function rideStartFromFileName(file: string): number | undefined {
  const m = file.match(/^(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})\.fit$/i);
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s] = m.map(Number) as number[];
  const ms = new Date(y as number, (mo as number) - 1, d as number, h as number, mi as number, s as number).getTime();
  return Number.isFinite(ms) ? ms : undefined;
}
