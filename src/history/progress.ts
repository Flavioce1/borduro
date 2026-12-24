import { loadGap, rideLoads, type LoadGap } from "../coach/rider";
import { dailyTrainingLoad, LOAD_HISTORY_DAYS, rideLoad } from "../engine/load";
import type { RideStats } from "./rideStats";

/**
 * The rider's training week after week, for the profile screen. Same loads and same averages as the freshness the
 * coach is told (src/engine/load.ts, src/coach/rider.ts), and the same rule for when they mean nothing: a day whose
 * history is too short, too patchy or mostly without power has no fitness and no fatigue, rather than a wrong one.
 */
export interface ProgressWeek {
  /** Monday 00:00, local time. */
  startMs: number;
  rides: number;
  hours: number;
  /** Load of the week, in points; absent when it had rides but none with measured power. */
  load?: number;
  /** Rides without measured power, left out of the load. */
  ridesWithoutPower: number;
  /** Averages at the end of the week (of yesterday for the current week). */
  chronic?: number;
  acute?: number;
}

export interface ProgressDay {
  /** End of the day. */
  endMs: number;
  chronic?: number;
  acute?: number;
}

export interface PowerRecord {
  windowS: number;
  watts: number;
  /** Watts above the best effort before that ride. */
  gainW: number;
  dateMs: number;
}

export interface RiderProgress {
  /** Oldest first, up to the current week; starts at the first ride when the history is shorter. */
  weeks: ProgressWeek[];
  /** Every day of these weeks up to yesterday. */
  days: ProgressDay[];
  /** Why fitness and fatigue are not known today. */
  gap?: LoadGap;
  /** Best efforts of these weeks that beat every ride before; absent when there is too little to compare with. */
  records?: PowerRecord[];
}

const DAY_MS = 86_400_000;
export const PROGRESS_WEEKS = 12;

/** Monday 00:00 local time, `weeksAgo` weeks before the week of `ms` (by calendar, so clock changes do not shift it). */
function mondayOf(ms: number, weeksAgo = 0): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7) - 7 * weeksAgo).getTime();
}

/**
 * Efforts since `sinceMs` that are the best ever for their duration. A first effort is not a record: there must be
 * rides to beat, the oldest one at least six weeks before.
 */
function recentRecords(rides: readonly RideStats[], sinceMs: number): PowerRecord[] | undefined {
  const byWindow = new Map<number, { dateMs: number; watts: number }[]>();
  for (const ride of rides) {
    for (const { windowS, watts } of ride.curve) {
      const list = byWindow.get(windowS) ?? [];
      list.push({ dateMs: ride.startMs, watts: Math.round(watts) });
      byWindow.set(windowS, list);
    }
  }
  let comparable = false;
  const records: PowerRecord[] = [];
  for (const [windowS, efforts] of [...byWindow].sort((a, b) => a[0] - b[0])) {
    const first = efforts[0]!;
    if (efforts.at(-1)!.dateMs - first.dateMs >= LOAD_HISTORY_DAYS * DAY_MS) comparable = true;
    // The oldest ride wins a tie: equalling a best effort is not beating it.
    const best = efforts.reduce((m, e) => (e.watts > m.watts ? e : m), first);
    if (best.dateMs < sinceMs || best.dateMs - first.dateMs < LOAD_HISTORY_DAYS * DAY_MS) continue;
    const before = Math.max(...efforts.filter((e) => e.dateMs < best.dateMs).map((e) => e.watts));
    records.push({ windowS, watts: best.watts, gainW: best.watts - before, dateMs: best.dateMs });
  }
  return comparable ? records : undefined;
}

export function buildProgress(rides: readonly RideStats[], cp: number, nowMs: number): RiderProgress {
  const known = rides.filter((r) => r.startMs <= nowMs).sort((a, b) => a.startMs - b.startMs);
  const gap = loadGap(known, cp, nowMs);
  const oldest = known[0];
  if (!oldest) return { weeks: [], days: [], ...(gap && { gap }) };

  const starts = Array.from({ length: PROGRESS_WEEKS }, (_, i) => mondayOf(nowMs, PROGRESS_WEEKS - 1 - i));
  const sinceMs = starts[0]!;

  const averages = new Map(dailyTrainingLoad(rideLoads(known, cp), nowMs - DAY_MS).map((d) => [d.day, d]));
  const yesterday = Math.floor(nowMs / DAY_MS) - 1;
  const days: ProgressDay[] = [];
  for (let ago = 0; ; ago++) {
    const endMs = (yesterday - ago + 1) * DAY_MS;
    if (endMs <= Math.max(sinceMs, mondayOf(oldest.startMs))) break;
    // Judged as the coach would have judged it the day after.
    const value = loadGap(known, cp, nowMs - ago * DAY_MS) ? undefined : averages.get(yesterday - ago);
    days.unshift({ endMs, ...(value && { chronic: value.chronic, acute: value.acute }) });
  }

  const weeks = starts.flatMap((startMs, i): ProgressWeek[] => {
    const endMs = starts[i + 1] ?? Infinity;
    if (endMs <= oldest.startMs) return [];
    const ridden = known.filter((r) => r.startMs >= startMs && r.startMs < endMs);
    const loads = ridden.flatMap((r) => rideLoad(r, cp) ?? []);
    // Half a day of slack: days end at midnight UTC, weeks at midnight local time.
    const last = days.findLast((d) => d.endMs <= endMs + DAY_MS / 2 && d.endMs > startMs + DAY_MS / 2);
    return [{
      startMs,
      rides: ridden.length,
      hours: ridden.reduce((s, r) => s + r.durationS, 0) / 3600,
      ...((loads.length > 0 || ridden.length === 0) && { load: loads.reduce((a, b) => a + b, 0) }),
      ridesWithoutPower: ridden.length - loads.length,
      ...(last?.chronic !== undefined && { chronic: last.chronic, acute: last.acute }),
    }];
  });

  const records = recentRecords(known, sinceMs);
  return { weeks, days, ...(gap && { gap }), ...(records && { records }) };
}
