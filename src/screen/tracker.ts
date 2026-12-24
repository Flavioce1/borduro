import type { DisplayValues, ScreenGame, Value } from "./display";

/**
 * Turns successive readings of a game's display into values that can be trusted. A misread digit gives a sudden
 * jump, so a value that jumps waits for the next reading to agree. Distance follows one more rule: it only moves
 * forward, no faster than the rider. A value that cannot be confirmed is left out, never guessed.
 */

export interface ScreenReading {
  game: ScreenGame;
  /** When the display was captured (ms). */
  atMs: number;
  /** Distance shown by the game, in metres. */
  distanceM?: number;
  distanceDecimals?: number;
  speedKmh?: number;
  speedDecimals?: number;
  /** Average speed over the last 5 minutes, from the distance (km/h). */
  trendSpeedKmh?: number;
  powerW?: number;
  hr?: number;
  cadence?: number;
  /** When the distance started again from zero: another ride began (ms). */
  rideStartMs?: number;
}

type Metric = "speedKmh" | "powerW" | "hr" | "cadence";

/** A heart rate of 0 is the game saying that it has no sensor. */
const RANGE: Record<Metric, [number, number]> = { speedKmh: [0, 130], powerW: [0, 2500], hr: [0, 230], cadence: [0, 220] };
/** Change from one reading to the next (about a second) beyond which the value waits to be confirmed. */
const JUMP: Record<Metric, number> = { speedKmh: 8, powerW: 200, hr: 10, cadence: 25 };
/** Readings that must agree on a value after a jump. Power really does jump, in a sprint. */
const CONFIRM_JUMP: Record<Metric, number> = { speedKmh: 3, powerW: 2, hr: 3, cadence: 3 };
/** "155" read as "55": a power that gains or loses a digit by more than this waits to be confirmed, whatever its size. */
const DIGIT_JUMP_W = 40;
/** A value not read again for this long is no longer current. */
const HOLD_MS = 4000;
/** After this long without a reading, the previous value says nothing of the next one. */
const FORGET_MS = 15_000;

/** Slack on the distance ridden between two readings: one step of the display and a late frame. */
const DISTANCE_SLACK_M = 150;
/** Readings that must agree before a distance out of line with the previous ones is taken. */
const CONFIRMATIONS = 3;
/**
 * A misread digit stays the same as long as the number itself, 10 s or more: a distance that jumps ahead must also
 * move on, or last this long.
 */
const AHEAD_MS = 20_000;
/** Seconds a zero must last to be a new ride. */
const ZERO_MS = 4000;
/** No ride is longer. */
const MAX_DISTANCE_M = 1_000_000;
/** A distance back under this is a new ride. */
const NEW_RIDE_M = 300;
const TREND_WINDOW_MS = 300_000;
const TREND_MIN_MS = 60_000;

interface Seen {
  value: number;
  decimals: number;
  atMs: number;
}

export class ScreenTracker {
  private readonly values = new Map<Metric, Seen>();
  private readonly pending = new Map<Metric, Seen & { count: number }>();
  private distance: Seen | undefined;
  /** Readings out of line with the accepted distance, in a row and in line with one another. */
  private candidate: { first: Seen; last: Seen; count: number } | undefined;
  /** Readings in a row that went down: the number shown is the distance to go, not the distance ridden. */
  private falling: { last: Seen; count: number } | undefined;
  private countsDown = false;
  private rideStartMs: number | undefined;
  private history: { atMs: number; distanceM: number }[] = [];

  constructor(private readonly game: ScreenGame) {}

  /** Takes one reading of the display and gives what is known at that moment; undefined when nothing is. */
  add(read: DisplayValues, atMs: number): ScreenReading | undefined {
    for (const metric of ["speedKmh", "powerW", "hr", "cadence"] as const) this.addValue(metric, read[metric], atMs);
    if (read.distanceKm) this.addDistance({ value: Math.round(read.distanceKm.value * 1000), decimals: read.distanceKm.decimals, atMs });
    return this.current(atMs);
  }

  current(nowMs: number): ScreenReading | undefined {
    const fresh = (seen: Seen | undefined) => (seen && nowMs - seen.atMs <= HOLD_MS ? seen : undefined);
    const distance = this.countsDown ? undefined : fresh(this.distance);
    const speed = fresh(this.values.get("speedKmh"));
    const power = fresh(this.values.get("powerW"));
    const hr = fresh(this.values.get("hr"));
    const cadence = fresh(this.values.get("cadence"));
    const known = [distance, speed, power, hr, cadence].filter((s) => s !== undefined);
    if (known.length === 0) return undefined;
    const trend = this.trendSpeedKmh();
    return {
      game: this.game,
      atMs: Math.max(...known.map((s) => s.atMs)),
      ...(distance && { distanceM: distance.value, distanceDecimals: distance.decimals }),
      ...(speed && { speedKmh: speed.value, speedDecimals: speed.decimals }),
      ...(trend !== undefined && { trendSpeedKmh: trend }),
      ...(power && { powerW: power.value }),
      ...(hr && { hr: hr.value }),
      ...(cadence && { cadence: cadence.value }),
      ...(this.rideStartMs !== undefined && { rideStartMs: this.rideStartMs }),
    };
  }

  private addValue(metric: Metric, read: Value | undefined, atMs: number): void {
    const [min, max] = RANGE[metric];
    if (!read || read.value < min || read.value > max) return;
    if (metric === "hr" && read.value > 0 && read.value < 30) return;
    const seen: Seen = { ...read, atMs };
    const close = (other: Seen | undefined) => {
      if (!other || atMs - other.atMs > FORGET_MS) return false;
      const change = Math.abs(other.value - seen.value);
      const digits = metric === "powerW" && change > DIGIT_JUMP_W && String(other.value).length !== String(seen.value).length;
      // "8.2" read as "8": a game keeps the same number of decimals.
      return change <= JUMP[metric] && !digits && other.decimals === seen.decimals;
    };
    const known = this.values.get(metric);
    const pending = this.pending.get(metric);
    const count = close(pending) ? pending!.count + 1 : 1;
    // Nothing recent to contradict: two readings that agree are enough.
    const needed = known && atMs - known.atMs <= FORGET_MS ? CONFIRM_JUMP[metric] : 2;
    if (close(known) || count >= needed) {
      this.values.set(metric, seen);
      this.pending.delete(metric);
    } else this.pending.set(metric, { ...seen, count });
  }

  /** Could the rider have gone from one distance to the other? */
  private follows(from: Seen, to: Seen): boolean {
    const dtS = Math.max(0, to.atMs - from.atMs) / 1000;
    const speedKmh = Math.max(40, (this.values.get("speedKmh")?.value ?? 60) * 1.5);
    const ridden = to.value - from.value;
    return ridden >= 0 && ridden <= (speedKmh / 3.6) * dtS + DISTANCE_SLACK_M;
  }

  private addDistance(seen: Seen): void {
    if (seen.value > MAX_DISTANCE_M) return;
    if (this.falling && seen.value > this.falling.last.value) this.falling = undefined;
    // After a long gap almost any distance ahead is possible: it takes a second reading.
    const recent = this.distance && seen.atMs - this.distance.atMs <= FORGET_MS;
    if (this.distance && this.follows(this.distance, seen) && (recent || (this.candidate && this.follows(this.candidate.last, seen)))) {
      this.accept(seen);
      return;
    }
    this.watchDirection(seen);
    const inLine = this.candidate && this.follows(this.candidate.last, seen);
    this.candidate = inLine ? { first: this.candidate!.first, last: seen, count: this.candidate!.count + 1 } : { first: seen, last: seen, count: 1 };
    // Nothing to contradict yet: two readings that agree are enough.
    if (this.candidate.count < (this.distance ? CONFIRMATIONS : 2)) return;
    // Below the accepted distance: it must be seen going up, or stand at zero, or it may just be a slow countdown.
    const { first } = this.candidate;
    const lasted = seen.atMs - first.atMs;
    const moved = seen.value > first.value;
    if (this.distance && seen.value < this.distance.value && !moved && !(seen.value === 0 && !this.countsDown && lasted >= ZERO_MS)) return;
    if (this.distance && seen.value > this.distance.value && !moved && lasted < AHEAD_MS) return;
    if (this.distance && seen.value < NEW_RIDE_M && seen.value < this.distance.value) this.rideStartMs = seen.atMs;
    this.history = [];
    this.countsDown = false;
    this.falling = undefined;
    this.accept(seen);
  }

  private accept(seen: Seen): void {
    this.distance = seen;
    this.candidate = undefined;
    const last = this.history.at(-1);
    if (!last || seen.atMs - last.atMs >= 1000) this.history.push({ atMs: seen.atMs, distanceM: seen.value });
    while (this.history.length > 1 && seen.atMs - this.history[0]!.atMs > TREND_WINDOW_MS) this.history.shift();
  }

  /** Small steps down, several times in a row, are a countdown. */
  private watchDirection(seen: Seen): void {
    const from = this.falling?.last ?? this.distance;
    if (!from || seen.value >= from.value) return;
    const back: Seen = { ...from, value: seen.value };
    if (this.follows(back, { ...seen, value: from.value })) {
      this.falling = { last: seen, count: (this.falling?.count ?? 0) + 1 };
      if (this.falling.count >= CONFIRMATIONS) this.countsDown = true;
    } else this.falling = undefined;
  }

  private trendSpeedKmh(): number | undefined {
    const first = this.history[0];
    const last = this.history.at(-1);
    if (!first || !last || last.atMs - first.atMs < TREND_MIN_MS) return undefined;
    return ((last.distanceM - first.distanceM) / ((last.atMs - first.atMs) / 1000)) * 3.6;
  }
}
