/**
 * Sensor event log: what happened to each Bluetooth sensor during a session, shaped so that drop-outs can be
 * analysed after the ride (scripts/sensor-log-report.ts) without the rider noting anything.
 *
 * The renderer feeds every reading, link event and skin-contact flag into a SensorEventShaper, which emits only
 * what is worth keeping: link events, changes of a reading's status, changes of the contact flag, and one compact
 * line per metric per minute. Never one line per sample. The main process writes the events as JSON Lines
 * (app/main/sensorLogFile.ts).
 *
 * Privacy: device ids and names are the rider's own hardware; no position, no other rider, nothing leaves the computer.
 */
import { LIMITS, LiveReadings, type Metric, type ReadingStatus } from "./liveReadings";

export type SensorKind = "power" | "hr";

/** Which sensor delivers a metric (cadence comes with power). */
export const SENSOR_OF: Record<Metric, SensorKind> = { power: "power", cadence: "power", hr: "hr" };

/** Link events reported by the Bluetooth layer (app/renderer/src/ble/sensors.ts). */
export type LinkEvent =
  | { kind: "connected"; deviceId: string; deviceName: string }
  | { kind: "connect-failed"; error: string }
  /** gattserverdisconnected while the sensor was wanted. */
  | { kind: "disconnected" }
  /** Connected, but nothing has arrived for a while: the app connects again. */
  | { kind: "silent" }
  | { kind: "reconnect-attempt"; attempt: number }
  | { kind: "reconnected"; attempt: number }
  | { kind: "reconnect-failed"; attempt: number; error: string }
  | { kind: "gave-up"; attempts: number }
  /** The rider disconnected the sensor (not a drop-out). */
  | { kind: "closed" };

export type LinkEventType = LinkEvent["kind"];

/** Every event of the log; `atMs` is the wall-clock time it happened (the main process turns it into `t` and `ms`). */
export type SensorLogEvent =
  | {
      type: LinkEventType;
      atMs: number;
      sensor: SensorKind;
      deviceId?: string;
      deviceName?: string;
      attempt?: number;
      attempts?: number;
      /** Since the disconnection, for reconnection outcomes. */
      afterMs?: number;
      error?: string;
    }
  | {
      type: "status";
      atMs: number;
      sensor: SensorKind;
      metric: Metric;
      from: ReadingStatus;
      to: ReadingStatus;
      /** Age of the last reading when the change was seen. */
      ageMs?: number;
      lastRaw?: number;
      /** Back to ok: time without a reading before this one. */
      gapMs?: number;
    }
  | { type: "contact"; atMs: number; sensor: "hr"; from: boolean | null; to: boolean | null }
  | {
      type: "minute";
      atMs: number;
      sensor: SensorKind;
      metric: Metric;
      /** Wall-clock start of the minute. */
      startMs: number;
      count: number;
      /** Longest time without a notification seen in that minute (from the previous notification, even an earlier minute). */
      maxGapMs: number;
      min?: number;
      median?: number;
      max?: number;
    };

const LINK_TYPES: readonly LinkEventType[] = [
  "connected",
  "connect-failed",
  "disconnected",
  "silent",
  "reconnect-attempt",
  "reconnected",
  "reconnect-failed",
  "gave-up",
  "closed",
];
const METRICS: readonly Metric[] = ["power", "hr", "cadence"];
const STATUSES: readonly ReadingStatus[] = ["ok", "missing", "stale", "aberrant"];

const MINUTE_MS = 60_000;
/** Silent minutes written one by one before the shaper skips ahead (a computer asleep for hours). */
const MAX_SILENT_MINUTES = 30;

const round1 = (x: number) => Math.round(x * 10) / 10;

function median(sorted: number[]): number | undefined {
  if (sorted.length === 0) return undefined;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

interface MinuteWindow {
  index: number;
  values: number[];
  maxGapMs: number;
}

interface MetricState {
  /** Status last written to the log. */
  status: ReadingStatus;
  /** A value arrived since the sensor connected: minute lines are written while this holds. */
  tracked: boolean;
  lastAtMs?: number;
  window?: MinuteWindow;
}

/**
 * Turns the stream of readings and link events into log events. Pure: time is passed in, events go to `emit`.
 * Call `tick` about once a second so that a reading going stale is seen even though nothing arrives.
 */
export class SensorEventShaper {
  private readonly readings = new LiveReadings();
  private readonly metrics = new Map<Metric, MetricState>();
  private contactFlag: boolean | null | undefined;
  private readonly devices = new Map<SensorKind, { deviceId: string; deviceName: string }>();
  private readonly lostAtMs = new Map<SensorKind, number>();

  constructor(private readonly emit: (event: SensorLogEvent) => void) {}

  private state(metric: Metric): MetricState {
    let s = this.metrics.get(metric);
    if (!s) {
      s = { status: "missing", tracked: false };
      this.metrics.set(metric, s);
    }
    return s;
  }

  link(sensor: SensorKind, event: LinkEvent, nowMs: number): void {
    const base = { atMs: nowMs, sensor };
    switch (event.kind) {
      case "connected":
        this.devices.set(sensor, { deviceId: event.deviceId, deviceName: event.deviceName });
        this.lostAtMs.delete(sensor);
        this.forget(sensor, nowMs);
        if (sensor === "hr") this.contactFlag = undefined;
        this.emit({ type: "connected", ...base, deviceId: event.deviceId, deviceName: event.deviceName });
        return;
      case "connect-failed":
        this.emit({ type: "connect-failed", ...base, error: event.error });
        return;
      case "disconnected":
        this.lostAtMs.set(sensor, nowMs);
        this.emit({ type: "disconnected", ...base, ...this.devices.get(sensor) });
        return;
      case "silent":
        this.lostAtMs.set(sensor, nowMs);
        this.emit({ type: "silent", ...base });
        return;
      case "reconnect-attempt":
        this.emit({ type: "reconnect-attempt", ...base, attempt: event.attempt, ...this.since(sensor, nowMs) });
        return;
      case "reconnected":
        this.emit({ type: "reconnected", ...base, attempt: event.attempt, ...this.since(sensor, nowMs) });
        this.lostAtMs.delete(sensor);
        return;
      case "reconnect-failed":
        this.emit({ type: "reconnect-failed", ...base, attempt: event.attempt, error: event.error, ...this.since(sensor, nowMs) });
        return;
      case "gave-up":
        this.emit({ type: "gave-up", ...base, attempts: event.attempts, ...this.since(sensor, nowMs) });
        this.lostAtMs.delete(sensor);
        this.forget(sensor, nowMs);
        return;
      case "closed":
        this.emit({ type: "closed", ...base });
        this.lostAtMs.delete(sensor);
        this.forget(sensor, nowMs);
        return;
    }
  }

  private since(sensor: SensorKind, nowMs: number): { afterMs?: number } {
    const at = this.lostAtMs.get(sensor);
    return at === undefined ? {} : { afterMs: nowMs - at };
  }

  /** The sensor's metrics start over: the minute in progress is written, then nothing until a new value. */
  private forget(sensor: SensorKind, nowMs: number): void {
    for (const metric of METRICS) {
      if (SENSOR_OF[metric] !== sensor) continue;
      const s = this.state(metric);
      this.flushWindow(metric, s, nowMs);
      this.metrics.set(metric, { status: "missing", tracked: false });
      this.readings.clear(metric);
    }
  }

  value(metric: Metric, value: number, nowMs: number): void {
    const s = this.state(metric);
    const previousAt = s.lastAtMs;
    this.rollWindow(metric, s, nowMs);
    const w = (s.window ??= { index: Math.floor(nowMs / MINUTE_MS), values: [], maxGapMs: 0 });
    w.values.push(value);
    if (previousAt !== undefined) w.maxGapMs = Math.max(w.maxGapMs, nowMs - previousAt);
    s.lastAtMs = nowMs;
    s.tracked = true;
    this.readings.set(metric, value, nowMs);
    this.checkStatus(metric, s, nowMs, previousAt);
  }

  /** Skin-contact flag of a heart-rate notification (undefined: the strap does not report it). Logged on change only. */
  contact(flag: boolean | undefined, nowMs: number): void {
    const next = flag ?? null;
    if (this.contactFlag === next) return;
    this.emit({ type: "contact", atMs: nowMs, sensor: "hr", from: this.contactFlag ?? null, to: next });
    this.contactFlag = next;
  }

  tick(nowMs: number): void {
    for (const metric of METRICS) {
      const s = this.metrics.get(metric);
      if (!s?.tracked) continue;
      this.rollWindow(metric, s, nowMs);
      this.checkStatus(metric, s, nowMs, s.lastAtMs);
    }
  }

  /** Writes the minutes in progress (when the window closes). */
  flush(nowMs: number): void {
    for (const metric of METRICS) {
      const s = this.metrics.get(metric);
      if (s?.tracked) this.flushWindow(metric, s, nowMs);
    }
  }

  private checkStatus(metric: Metric, s: MetricState, nowMs: number, previousAt: number | undefined): void {
    const reading = this.readings.get(metric, nowMs);
    if (reading.status === s.status) return;
    const back = reading.status === "ok" && previousAt !== undefined && s.status !== "missing";
    this.emit({
      type: "status",
      atMs: nowMs,
      sensor: SENSOR_OF[metric],
      metric,
      from: s.status,
      to: reading.status,
      ...(reading.ageMs !== undefined && { ageMs: reading.ageMs }),
      ...(reading.lastRaw !== undefined && { lastRaw: round1(reading.lastRaw) }),
      ...(back && { gapMs: nowMs - previousAt }),
    });
    s.status = reading.status;
  }

  /** Closes every minute that ended before `nowMs`, including silent ones while the metric is tracked. */
  private rollWindow(metric: Metric, s: MetricState, nowMs: number): void {
    const index = Math.floor(nowMs / MINUTE_MS);
    if (!s.tracked) return;
    // A metric that went silent still gets its minute lines, so a long gap shows up as count 0.
    s.window ??= { index, values: [], maxGapMs: 0 };
    // After the computer slept, the minutes it missed are not written one by one: the next line shows the gap.
    if (index - s.window.index > MAX_SILENT_MINUTES) {
      this.flushWindow(metric, s, (s.window.index + 1) * MINUTE_MS);
      s.window = { index, values: [], maxGapMs: 0 };
      return;
    }
    while (s.window.index < index) {
      const endMs: number = (s.window.index + 1) * MINUTE_MS;
      this.flushWindow(metric, s, endMs);
      s.window = { index: Math.floor(endMs / MINUTE_MS), values: [], maxGapMs: 0 };
    }
  }

  private flushWindow(metric: Metric, s: MetricState, atMs: number): void {
    const w = s.window;
    if (!w) return;
    s.window = undefined;
    const startMs = w.index * MINUTE_MS;
    const endMs = Math.min(atMs, startMs + MINUTE_MS);
    // The silence at the end of the minute counts too.
    const tailGap = s.lastAtMs !== undefined ? endMs - s.lastAtMs : 0;
    const sorted = w.values.filter(Number.isFinite).sort((a, b) => a - b);
    const mid = median(sorted);
    this.emit({
      type: "minute",
      atMs: endMs,
      sensor: SENSOR_OF[metric],
      metric,
      startMs,
      count: w.values.length,
      maxGapMs: Math.max(w.maxGapMs, tailGap),
      ...(sorted.length > 0 && { min: round1(sorted[0] as number), median: round1(mid as number), max: round1(sorted[sorted.length - 1] as number) }),
    });
  }
}

/** Staleness limit of a metric, for the report. */
export const staleLimitMs = (metric: Metric): number => LIMITS[metric].staleMs;

const MAX_TEXT = 200;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const text = (v: unknown): string | undefined => (typeof v === "string" ? v.slice(0, MAX_TEXT) : undefined);
const oneOf = <T extends string>(values: readonly T[], v: unknown): T | undefined =>
  values.includes(v as T) ? (v as T) : undefined;
const flag = (v: unknown): boolean | null | undefined => (v === true || v === false || v === null ? v : undefined);

/**
 * Keeps only a well-formed event with known fields (the main process checks what the renderer sends before
 * writing it). Returns undefined for anything else.
 */
export function sanitizeEvent(input: unknown): SensorLogEvent | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const e = input as Record<string, unknown>;
  const sensor = oneOf<SensorKind>(["power", "hr"], e.sensor);
  if (!isNum(e.atMs) || !sensor) return undefined;
  const atMs = e.atMs;
  const linkType = oneOf(LINK_TYPES, e.type);
  if (linkType) {
    const deviceId = text(e.deviceId);
    const deviceName = text(e.deviceName);
    const error = text(e.error);
    return {
      type: linkType,
      atMs,
      sensor,
      ...(deviceId !== undefined && { deviceId }),
      ...(deviceName !== undefined && { deviceName }),
      ...(isNum(e.attempt) && { attempt: Math.round(e.attempt) }),
      ...(isNum(e.attempts) && { attempts: Math.round(e.attempts) }),
      ...(isNum(e.afterMs) && { afterMs: Math.round(e.afterMs) }),
      ...(error !== undefined && { error }),
    };
  }
  if (e.type === "status") {
    const metric = oneOf(METRICS, e.metric);
    const from = oneOf(STATUSES, e.from);
    const to = oneOf(STATUSES, e.to);
    if (!metric || !from || !to || SENSOR_OF[metric] !== sensor) return undefined;
    return {
      type: "status",
      atMs,
      sensor,
      metric,
      from,
      to,
      ...(isNum(e.ageMs) && { ageMs: Math.round(e.ageMs) }),
      ...(isNum(e.lastRaw) && { lastRaw: round1(e.lastRaw) }),
      ...(isNum(e.gapMs) && { gapMs: Math.round(e.gapMs) }),
    };
  }
  if (e.type === "contact") {
    const from = flag(e.from);
    const to = flag(e.to);
    if (sensor !== "hr" || from === undefined || to === undefined) return undefined;
    return { type: "contact", atMs, sensor, from, to };
  }
  if (e.type === "minute") {
    const metric = oneOf(METRICS, e.metric);
    if (!metric || SENSOR_OF[metric] !== sensor || !isNum(e.startMs) || !isNum(e.count) || !isNum(e.maxGapMs)) return undefined;
    const stats = isNum(e.min) && isNum(e.median) && isNum(e.max) ? { min: round1(e.min), median: round1(e.median), max: round1(e.max) } : {};
    return {
      type: "minute",
      atMs,
      sensor,
      metric,
      startMs: e.startMs,
      count: Math.max(0, Math.round(e.count)),
      maxGapMs: Math.max(0, Math.round(e.maxGapMs)),
      ...stats,
    };
  }
  return undefined;
}
