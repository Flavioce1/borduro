import type { RouteKey } from "./course";
import type { RouteProgressEvent } from "./routeLog";

/**
 * Where the game's finish line falls, in ride metres (the distance of the activity file, lead-in included).
 *
 * The log gives each route a length and a lead-in. On most routes the game ends the first lap at lead-in + length
 * (measured on the rides behind this module: within 0.4 % on a 3.3 km and a 4.2 km lead-in), and that stays the
 * default. Some routes do not follow it: on a loop whose lead-in runs on the loop itself the game can end the lap
 * before lead-in + length (0.5 km early on one ride). Nothing in the route's stats line tells the two apart, and
 * neither does where checkpoint 0 is hit: the game finds it at the start of routes of both kinds.
 *
 * What the game does log while riding is its own progress: checkpoint 1 where the lead-in ends, then checkpoint k of
 * N, and "Route complete" at checkpoint N. The checkpoints are not evenly spaced (up to 300 m RMS off an even
 * spacing on some routes), so k / N alone is unreliable. They are fixed points of the road, though: once a ride has
 * been logged to the finish, the ride metres from each checkpoint to the finish are known for the next ride on the
 * same route. So:
 * - first ride: lead-in + length, unless a dense, regular sequence points to a different finish late in the lap;
 * - an earlier ride on the route, logged to its finish: the finish measured on it, laid on the checkpoints of this
 *   ride as they are hit (each checked against the earlier ride's spacing, so a ride on another path is not used);
 * - "Route complete" on this ride: the finish is there, and each later lap ends one length further.
 */

/** A ride's checkpoints and finish in ride metres, kept in the course index for the next rides on the route. */
export interface FinishRecord {
  /** Number of checkpoints of the route. */
  n: number;
  /** Lead-in of that ride, metres (an event can start elsewhere than a free ride). */
  leadinM: number;
  /** Ride metres of the first "Route complete". */
  finishM: number;
  /** Ride metres of checkpoint k (index k - 1) on the first lap, null where it was not logged or not mapped. */
  anchorsM: (number | null)[];
  /** Ride metres of one lap, from several "Route complete" on that ride (a loop ridden more than once). */
  lapM?: number;
}

/** The game's progress on the ride under way, in ride metres where the ride file already covers it. */
export interface RideCheckpoints {
  n?: number;
  /** Ride metres of checkpoint k (index k - 1) on the first lap. */
  anchorsM: (number | null)[];
  /** Highest checkpoint hit so far on the first lap, mapped or not. */
  lastK?: number;
  /** Ride metres of each "Route complete", in order; null when the ride file does not reach it yet. */
  completionsM: (number | null)[];
  /** Local time of each "Route complete". */
  completionsAtMs: number[];
}

export type FinishBasis = "nominal" | "projected" | "learned" | "complete";

export interface FinishEstimate {
  /** End of the first lap in ride metres. */
  finishM: number;
  /** lead-in + length, the default. */
  nominalM: number;
  basis: FinishBasis;
  /** "Route complete" logged so far on this ride. */
  completions: number;
  /** Highest checkpoint hit and how many there are. */
  checkpoint?: { k: number; n: number };
  /** Ride metres of one lap when measured (several "Route complete"); else a lap is the route's length. */
  lapM?: number;
}

/** A learned finish further than this from lead-in + length is not trusted. */
export const MAX_FINISH_SHIFT_M = 1000;
const MAX_FINISH_SHIFT_SHARE = 0.05;
export const maxFinishShiftM = (nominalM: number): number => Math.max(MAX_FINISH_SHIFT_M, MAX_FINISH_SHIFT_SHARE * nominalM);
/** Spacing check between this ride's checkpoints and an earlier ride's. */
const ANCHOR_TOLERANCE_M = 150;
const ANCHOR_TOLERANCE_SHARE = 0.02;
/** Earlier rides with the same lead-in, for a finish before any checkpoint is hit. */
const SAME_LEADIN_M = 20;
/** Two earlier rides further apart than this on the finish are not used for the start screen. */
const PREFILL_SPREAD_M = 100;
/** The log has whole seconds: a "Route complete" is mapped up to one second of riding away from the line. */
const LOG_SECOND_M = 15;

export const nominalFinishM = (route: RouteKey): number => route.leadinM + route.routeM;

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
};

function plausible(route: RouteKey, finishM: number): boolean {
  const nominal = nominalFinishM(route);
  return Number.isFinite(finishM) && Math.abs(finishM - nominal) <= maxFinishShiftM(nominal);
}

/** Ride metres at a local time, interpolated in the ride's samples; undefined outside them. */
export function rideMetresAt(samples: readonly { t: number; distanceM?: number }[], rideStartMs: number, atMs: number): number | undefined {
  return rideMetres(samples, rideStartMs)(atMs);
}

/**
 * The same for several times, each one searched from where the last one was found: a log is in the order of time, and
 * a long route has more than a thousand checkpoints.
 */
function rideMetres(samples: readonly { t: number; distanceM?: number }[], rideStartMs: number): (atMs: number) => number | undefined {
  let i = 0;
  let before: { t: number; d: number } | undefined;
  let lastT = -Infinity;
  return (atMs) => {
    const t = (atMs - rideStartMs) / 1000;
    // An earlier time than the last one (the computer's clock was set back): from the start again.
    if (t < lastT) {
      i = 0;
      before = undefined;
    }
    lastT = t;
    for (; i < samples.length; i++) {
      const s = samples[i] as { t: number; distanceM?: number };
      if (typeof s.distanceM !== "number" || !Number.isFinite(s.distanceM)) continue;
      if (s.t <= t) before = { t: s.t, d: s.distanceM };
      else {
        if (!before) return undefined;
        const f = s.t > before.t ? (t - before.t) / (s.t - before.t) : 0;
        return before.d + (s.distanceM - before.d) * f;
      }
    }
    // Exactly on the last sample (the log has whole seconds): still covered.
    return before && t - before.t < 1 ? before.d : undefined;
  };
}

/**
 * The checkpoints and completions of a ride, mapped to ride metres through its samples. `events` are those of the
 * ride (progressOfRide); `rideStartMs` is the absolute time of the file's first record.
 */
export function rideCheckpoints(
  events: readonly RouteProgressEvent[],
  samples: readonly { t: number; distanceM?: number }[],
  rideStartMs: number,
): RideCheckpoints {
  const out: RideCheckpoints = { anchorsM: [], completionsM: [], completionsAtMs: [] };
  const metresAt = rideMetres(samples, rideStartMs);
  let firstLap = true;
  for (const e of events) {
    if (e.kind === "complete") {
      out.completionsAtMs.push(e.atMs);
      out.completionsM.push(metresAt(e.atMs) ?? null);
      firstLap = false;
      continue;
    }
    if (e.kind !== "checkpoint" || !firstLap || e.k === undefined || e.n === undefined || e.k < 1 || e.k > e.n) continue;
    if (out.n !== undefined && out.n !== e.n) continue;
    out.n = e.n;
    out.lastK = Math.max(out.lastK ?? 0, e.k);
    while (out.anchorsM.length < e.k) out.anchorsM.push(null);
    // The first time a checkpoint is hit counts (a checkpoint can be logged again on the same pass).
    if (out.anchorsM[e.k - 1] === null) out.anchorsM[e.k - 1] = metresAt(e.atMs) ?? null;
  }
  return out;
}

/** What a ride logged to its finish leaves for the next rides on the route, or undefined. */
export function finishRecord(route: RouteKey, ride: RideCheckpoints): FinishRecord | undefined {
  const finishM = ride.completionsM[0];
  if (ride.n === undefined || finishM === null || finishM === undefined || !plausible(route, finishM)) return undefined;
  const lapM = measuredLap(route, ride);
  return {
    n: ride.n,
    leadinM: route.leadinM,
    finishM: Math.round(finishM),
    anchorsM: ride.anchorsM.map((a) => (a === null ? null : Math.round(a))),
    ...(lapM !== undefined && { lapM: Math.round(lapM) }),
  };
}

/**
 * Mean ride metres between this ride's "Route complete", when it logged several and they look like laps. Undefined
 * while the log's whole seconds explain the difference with the route's length: every lap left would repeat it, and
 * a race of ten short laps would see its finish move by 100 m.
 */
function measuredLap(route: RouteKey, ride: RideCheckpoints): number | undefined {
  const done = ride.completionsM.filter((d): d is number => d !== null);
  if (done.length < 2) return undefined;
  const laps = done.length - 1;
  const lapM = ((done[laps] as number) - (done[0] as number)) / laps;
  const offM = Math.abs(lapM - route.routeM);
  if (offM * laps <= LOG_SECOND_M) return undefined;
  return offM <= MAX_FINISH_SHIFT_SHARE * route.routeM ? lapM : undefined;
}

/**
 * The end of the first lap in ride metres, from the best of what is known: this ride's "Route complete", earlier
 * rides on the route laid on this ride's checkpoints (or, before any checkpoint, on its start when the lead-in is
 * the same), else a late projection from regular checkpoints or lead-in + length.
 */
export function estimateFinish(route: RouteKey, ride: RideCheckpoints | undefined, learned: readonly FinishRecord[]): FinishEstimate {
  const nominalM = nominalFinishM(route);
  const completions = ride?.completionsAtMs.length ?? 0;
  const checkpoint = ride?.n !== undefined && ride.lastK !== undefined ? { k: ride.lastK, n: ride.n } : undefined;
  const lapM = (ride && measuredLap(route, ride)) ?? (learned.some((r) => r.lapM !== undefined) ? median(learned.flatMap((r) => (r.lapM !== undefined ? [r.lapM] : []))) : undefined);
  const base = { nominalM, completions, ...(checkpoint && { checkpoint }), ...(lapM !== undefined && { lapM }) };
  const done = ride?.completionsM[0];
  if (done !== undefined && done !== null) return { ...base, finishM: done, basis: "complete" };

  const fromAnchors = ride ? learnedFromAnchors(route, ride, learned) : undefined;
  if (fromAnchors !== undefined) return { ...base, finishM: fromAnchors, basis: "learned" };
  // No checkpoint mapped yet: an earlier ride that started the same way.
  if (!ride || ride.anchorsM.every((a) => a === null)) {
    const fromStart = learnedFinish(route, learned);
    if (fromStart !== undefined) return { ...base, finishM: fromStart, basis: "learned" };
  }
  const projected = ride && learned.length === 0 ? projectedFinish(route, ride) : undefined;
  if (projected !== undefined) return { ...base, finishM: projected, basis: "projected" };
  return { ...base, finishM: nominalM, basis: "nominal" };
}

/** A first-lap projection needs this many checkpoints logged, and this share of the lap behind the rider. */
const MIN_PROJECTION_CHECKPOINTS = 50;
const MIN_PROJECTION_SHARE = 0.75;

/** Only extrapolate a dense first lap when the nominal error exceeds the observed spacing noise. */
function projectedFinish(route: RouteKey, ride: RideCheckpoints): number | undefined {
  const { n, anchorsM } = ride;
  const first = anchorsM[0];
  if (!n || first == null) return undefined;
  let i = anchorsM.length - 1;
  while (i > 0 && anchorsM[i] === null) i--;
  if (i < MIN_PROJECTION_CHECKPOINTS || i < MIN_PROJECTION_SHARE * (n - 1)) return undefined;
  const spacing = ((anchorsM[i] as number) - first) / i;
  const finish = first + spacing * (n - 1);
  const shift = Math.abs(finish - nominalFinishM(route));
  if (spacing <= 0 || shift < ANCHOR_TOLERANCE_M || !plausible(route, finish)) return undefined;
  for (let j = 1; j < i; j++) {
    const anchor = anchorsM[j];
    if (anchor == null || Math.abs(anchor - first - j * spacing) > shift / 2) return undefined;
  }
  return finish;
}

/**
 * The finish from the last checkpoint of this ride that an earlier ride also logged, with a consistent spacing. An
 * earlier ride whose spacing differs at its latest shared checkpoint is another road: it is dropped, not retried on
 * an earlier checkpoint where the difference is still small.
 */
function learnedFromAnchors(route: RouteKey, ride: RideCheckpoints, learned: readonly FinishRecord[]): number | undefined {
  const dropped = new Set<FinishRecord>();
  for (let i = ride.anchorsM.length - 1; i >= 0; i--) {
    const here = ride.anchorsM[i];
    if (here === null || here === undefined) continue;
    const estimates: number[] = [];
    for (const r of learned) {
      if (r.n !== ride.n || dropped.has(r)) continue;
      const then = r.anchorsM[i];
      if (then === null || then === undefined) continue;
      if (!sameSpacing(ride, r, i)) {
        dropped.add(r);
        continue;
      }
      estimates.push(here + (r.finishM - then));
    }
    if (estimates.length === 0) continue;
    const finishM = median(estimates);
    return plausible(route, finishM) ? finishM : undefined;
  }
  return undefined;
}

/**
 * The spacing from this ride's first mapped checkpoint to checkpoint i + 1 matches the earlier ride's: the rider is
 * on the same road. Without two checkpoints to compare, the anchor is taken as it is.
 */
function sameSpacing(ride: RideCheckpoints, r: FinishRecord, i: number): boolean {
  for (let j = 0; j < i; j++) {
    const a = ride.anchorsM[j];
    const b = r.anchorsM[j];
    if (a === null || a === undefined || b === null || b === undefined) continue;
    const live = (ride.anchorsM[i] as number) - a;
    const then = (r.anchorsM[i] as number) - b;
    return Math.abs(live - then) <= ANCHOR_TOLERANCE_M + ANCHOR_TOLERANCE_SHARE * Math.abs(then);
  }
  return true;
}

/**
 * The finish measured on earlier rides with the same lead-in, for the start screen. Undefined without such a ride,
 * when two of them disagree by more than 100 m, or when it is implausibly far from lead-in + length.
 */
export function learnedFinish(route: RouteKey, learned: readonly FinishRecord[]): number | undefined {
  const same = learned.filter((r) => Math.abs(r.leadinM - route.leadinM) <= SAME_LEADIN_M).map((r) => r.finishM);
  if (same.length === 0) return undefined;
  if (Math.max(...same) - Math.min(...same) > PREFILL_SPREAD_M) return undefined;
  const finishM = median(same);
  return plausible(route, finishM) ? finishM : undefined;
}

/**
 * How many laps of the route a race ending at `raceEndM` ride metres covers, when its distance was filled in from the
 * route: a whole number of laps after lead-in + length, or after `firstLapEndM` (a finish already learned). Undefined
 * for a distance that is not made of laps of this route (the rider's own target): it is then left as typed.
 */
export function lapsOf(route: RouteKey, raceEndM: number, firstLapEndM?: number): number | undefined {
  if (!(route.routeM > 0) || !Number.isFinite(raceEndM)) return undefined;
  for (const first of [nominalFinishM(route), ...(firstLapEndM !== undefined ? [firstLapEndM] : [])]) {
    const laps = Math.round((raceEndM - first) / route.routeM) + 1;
    if (laps < 1) continue;
    const expected = first + (laps - 1) * route.routeM;
    if (Math.abs(raceEndM - expected) <= Math.max(150, 0.005 * expected)) return laps;
  }
  return undefined;
}

/** End of lap `laps` in ride metres from the first lap's estimated end: each further lap is one length. */
export const lapEndM = (route: RouteKey, firstLapEndM: number, laps: number, lapM = route.routeM): number => firstLapEndM + (laps - 1) * lapM;

/** A correction of the finish is applied at most this fast, so the remaining distance never jumps. */
export const CORRECTION_RATE_M_PER_S = 25;
/** Changes of the estimate smaller than this are ignored, so two anchors cannot make it flicker. */
const CORRECTION_DEADBAND_M = 25;

export interface FinishLineState {
  /** Metres to add to the race distance as typed (negative: the game finishes earlier). */
  correctionM: number;
  /** The game logged the last lap of the race as complete. */
  finished: boolean;
}

/**
 * Moves the finish of a race to where the game puts it, without the remaining distance jumping back and forth:
 * - only a race whose distance is a whole number of laps of the route (filled in from it) is corrected;
 * - the correction follows the estimate at CORRECTION_RATE_M_PER_S at most, and ignores changes under 25 m;
 * - once the rider corrects the remaining distance by hand, nothing from the log changes it any more;
 * - "Route complete" for the last lap ends the race.
 */
/** What a FinishLine has learned, to carry on after a restart. */
export interface FinishLineSnapshot {
  laps: number | null | undefined;
  targetM: number;
  appliedM: number;
  manual: boolean;
  /** The finish was reached (absent in races saved before it was kept). */
  finished?: boolean;
}

export class FinishLine {
  /** Laps of the race; null when its distance is not made of laps of the route. */
  private laps: number | null | undefined;
  private targetM = 0;
  private appliedM = 0;
  private lastMs: number | undefined;
  private manual = false;
  private reached = false;

  snapshot(): FinishLineSnapshot {
    return { laps: this.laps, targetM: this.targetM, appliedM: this.appliedM, manual: this.manual, ...(this.finished && { finished: true }) };
  }

  /** The game logged the finish of the race, and the rider has not corrected the distance since. */
  get finished(): boolean {
    return this.reached && !this.manual;
  }

  /** What is known so far, without a new estimate. */
  state(): FinishLineState {
    return { correctionM: this.appliedM, finished: this.finished };
  }

  /** Starts from a saved state: the correction already applied stays, without moving on the first update. */
  restore(saved: FinishLineSnapshot): void {
    this.laps = saved.laps;
    this.targetM = saved.targetM;
    this.appliedM = saved.appliedM;
    this.manual = saved.manual;
    this.reached = saved.finished === true;
    this.lastMs = undefined;
  }

  /** The rider set the remaining distance by hand. */
  freeze(): void {
    this.manual = true;
  }

  update(route: RouteKey, estimate: FinishEstimate, raceEndM: number, nowMs: number): FinishLineState {
    if (this.manual) return this.state();
    if (this.laps === undefined) {
      const known = estimate.basis === "learned" || estimate.basis === "complete";
      this.laps = lapsOf(route, raceEndM, known ? estimate.finishM : undefined) ?? null;
    }
    if (this.laps === null) return { correctionM: 0, finished: false };
    const target = lapEndM(route, estimate.finishM, this.laps, estimate.lapM) - raceEndM;
    if (Math.abs(target - this.targetM) >= CORRECTION_DEADBAND_M) this.targetM = target;
    const dtS = this.lastMs === undefined ? 0 : Math.max(0, (nowMs - this.lastMs) / 1000);
    this.lastMs = nowMs;
    const step = CORRECTION_RATE_M_PER_S * dtS;
    const gap = this.targetM - this.appliedM;
    this.appliedM += Math.abs(gap) <= step ? gap : Math.sign(gap) * step;
    if (estimate.completions >= this.laps) this.reached = true;
    return this.state();
  }
}
