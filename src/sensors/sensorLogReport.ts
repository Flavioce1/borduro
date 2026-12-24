/**
 * Reads a sensor log (JSON Lines written by app/main/sensorLogFile.ts) and says, per sensor, when the signal
 * dropped, for how long, and why: the Bluetooth link was lost, the link stayed up but nothing arrived, the strap
 * reported poor skin contact, or the values were out of range. Used by scripts/sensor-log-report.ts.
 *
 * The causes point to different fixes: a lost link is range or interference (move the computer or a Bluetooth
 * adapter closer), silence with the link up is usually a weak battery or a sensor falling asleep, poor contact
 * and out-of-range heart rates are the strap against the skin.
 */
import type { Metric } from "./liveReadings";
import type { SensorKind } from "./sensorLog";

export type DropoutCause = "link-lost" | "poor-contact" | "aberrant" | "stale-link-up";

export const CAUSE_LABEL: Record<DropoutCause, string> = {
  "link-lost": "link lost",
  "poor-contact": "poor skin contact",
  aberrant: "aberrant values",
  "stale-link-up": "stale, link up",
};

export interface Dropout {
  metric: Metric;
  startMs: number;
  endMs: number;
  /** False when the reading never came back (sensor given up, closed, or session over). */
  recovered: boolean;
  endedBy?: "closed" | "session-end";
  cause: DropoutCause;
  lastRaw?: number;
}

export interface LinkLoss {
  startMs: number;
  endMs?: number;
  outcome: "reconnected" | "gave-up" | "closed" | "session-end";
  attempts: number;
}

export interface SensorReport {
  sensor: SensorKind;
  deviceName?: string;
  deviceId?: string;
  dropouts: Dropout[];
  linkLosses: LinkLoss[];
  /** Times the strap switched to "poor contact". */
  contactLosses: number;
  /** Whether the strap reports skin contact at all (undefined: no heart-rate notification seen). */
  contactSupported?: boolean;
  minutes: number;
  medianPerMinute?: number;
  longestGapMs?: number;
  /** Median notifications per minute in the first and last third of the session, when the rate fell by a fifth or more. */
  rateDrop?: { from: number; to: number };
  verdict: string;
}

export interface LogReport {
  sessions: number;
  firstMs?: number;
  lastMs?: number;
  lines: number;
  skipped: number;
  sensors: SensorReport[];
}

type Line = Record<string, unknown> & { type: string; tMs: number };

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** Parses JSON Lines, skipping anything unreadable; sorted by time (stable). */
export function parseLog(text: string): { lines: Line[]; skipped: number } {
  const lines: Line[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    try {
      const value: unknown = JSON.parse(raw);
      if (typeof value !== "object" || value === null) throw new Error("not an object");
      const record = value as Record<string, unknown>;
      const tMs = typeof record.t === "string" ? Date.parse(record.t) : NaN;
      if (typeof record.type !== "string" || !Number.isFinite(tMs)) throw new Error("no type or time");
      lines.push({ ...record, type: record.type, tMs });
    } catch {
      skipped++;
    }
  }
  lines.sort((a, b) => a.tMs - b.tMs);
  return { lines, skipped };
}

interface OpenDropout {
  metric: Metric;
  startMs: number;
  linkLost: boolean;
  poorContact: boolean;
  aberrant: boolean;
  lastRaw?: number;
}

interface Acc {
  sensor: SensorKind;
  deviceName?: string;
  deviceId?: string;
  dropouts: Dropout[];
  open: Map<Metric, OpenDropout>;
  linkLosses: LinkLoss[];
  linkDown?: LinkLoss;
  contact?: boolean | null;
  contactLosses: number;
  contactSupported?: boolean;
  counts: number[];
  longestGapMs?: number;
}

const causeOf = (d: OpenDropout): DropoutCause =>
  d.linkLost ? "link-lost" : d.poorContact ? "poor-contact" : d.aberrant ? "aberrant" : "stale-link-up";

/** Builds the per-sensor report from parsed lines. */
export function analyseLog(parsed: { lines: Line[]; skipped: number }): LogReport {
  const sensors = new Map<SensorKind, Acc>();
  const acc = (sensor: SensorKind): Acc => {
    let a = sensors.get(sensor);
    if (!a) {
      a = { sensor, dropouts: [], open: new Map(), linkLosses: [], contactLosses: 0, counts: [] };
      sensors.set(sensor, a);
    }
    return a;
  };
  let sessions = 0;
  let lastMs: number | undefined;

  const close = (a: Acc, metric: Metric, endMs: number, recovered: boolean, endedBy?: Dropout["endedBy"]) => {
    const d = a.open.get(metric);
    if (!d) return;
    a.open.delete(metric);
    a.dropouts.push({
      metric,
      startMs: d.startMs,
      endMs,
      recovered,
      ...(endedBy && { endedBy }),
      cause: causeOf(d),
      ...(d.lastRaw !== undefined && { lastRaw: d.lastRaw }),
    });
  };
  const endLinkDown = (a: Acc, endMs: number, outcome: LinkLoss["outcome"]) => {
    if (!a.linkDown) return;
    a.linkDown.endMs = endMs;
    a.linkDown.outcome = outcome;
    a.linkDown = undefined;
  };
  const endSession = (atMs: number) => {
    for (const a of sensors.values()) {
      for (const metric of [...a.open.keys()]) close(a, metric, atMs, false, "session-end");
      endLinkDown(a, atMs, "session-end");
      a.contact = undefined;
    }
  };

  for (const line of parsed.lines) {
    if (line.type === "session-start") {
      if (line.continued !== true) {
        if (lastMs !== undefined) endSession(lastMs);
        sessions++;
      }
      lastMs = line.tMs;
      continue;
    }
    lastMs = line.tMs;
    const sensor = line.sensor === "power" || line.sensor === "hr" ? line.sensor : undefined;
    if (!sensor) continue;
    const a = acc(sensor);
    const t = line.tMs;
    switch (line.type) {
      case "connected":
        if (typeof line.deviceName === "string") a.deviceName = line.deviceName;
        if (typeof line.deviceId === "string") a.deviceId = line.deviceId;
        // A manual reconnection after the app gave up.
        endLinkDown(a, t, "gave-up");
        break;
      case "disconnected":
        a.linkDown = { startMs: t, outcome: "session-end", attempts: 0 };
        a.linkLosses.push(a.linkDown);
        for (const d of a.open.values()) d.linkLost = true;
        break;
      case "reconnect-attempt":
      case "reconnect-failed":
        if (a.linkDown) a.linkDown.attempts = Math.max(a.linkDown.attempts, num(line.attempt) ?? 0);
        break;
      case "reconnected":
        if (a.linkDown) a.linkDown.attempts = Math.max(a.linkDown.attempts, num(line.attempt) ?? 0);
        endLinkDown(a, t, "reconnected");
        break;
      case "gave-up":
        if (a.linkDown) a.linkDown.attempts = Math.max(a.linkDown.attempts, num(line.attempts) ?? 0);
        endLinkDown(a, t, "gave-up");
        break;
      case "closed":
        for (const metric of [...a.open.keys()]) close(a, metric, t, false, "closed");
        endLinkDown(a, t, "closed");
        break;
      case "contact": {
        const to = line.to === true || line.to === false ? line.to : null;
        a.contactSupported = to !== null;
        if (to === false && a.contact !== false) {
          a.contactLosses++;
          for (const d of a.open.values()) d.poorContact = true;
        }
        a.contact = to;
        break;
      }
      case "status": {
        const metric = line.metric;
        if (metric !== "power" && metric !== "hr" && metric !== "cadence") break;
        const to = line.to;
        if (to === "ok") {
          close(a, metric, t, true);
          break;
        }
        if (to !== "stale" && to !== "aberrant") break;
        const lastRaw = num(line.lastRaw);
        const existing = a.open.get(metric);
        if (existing) {
          existing.aberrant ||= to === "aberrant";
          if (lastRaw !== undefined) existing.lastRaw = lastRaw;
          break;
        }
        // A stale reading stopped when its last value arrived, not when the staleness was noticed.
        const startMs = to === "stale" ? t - (num(line.ageMs) ?? 0) : t;
        a.open.set(metric, {
          metric,
          startMs,
          linkLost: a.linkDown !== undefined,
          poorContact: a.contact === false,
          aberrant: to === "aberrant",
          ...(lastRaw !== undefined && { lastRaw }),
        });
        break;
      }
      case "minute": {
        const primary = sensor === "hr" ? "hr" : "power";
        if (line.metric !== primary) break;
        const count = num(line.count);
        if (count !== undefined) a.counts.push(count);
        const gap = num(line.maxGapMs);
        if (gap !== undefined) a.longestGapMs = Math.max(a.longestGapMs ?? 0, gap);
        break;
      }
    }
  }
  if (lastMs !== undefined) endSession(lastMs);

  const firstMs = parsed.lines[0]?.tMs;
  return {
    sessions,
    ...(firstMs !== undefined && { firstMs }),
    ...(lastMs !== undefined && { lastMs }),
    lines: parsed.lines.length,
    skipped: parsed.skipped,
    sensors: (["power", "hr"] as const).filter((s) => sensors.has(s)).map((s) => finish(sensors.get(s) as Acc)),
  };
}

const medianOf = (xs: number[]): number => {
  const sorted = [...xs].sort((x, y) => x - y);
  return sorted[Math.floor(sorted.length / 2)] as number;
};

/** A strap with a weakening battery tends to send fewer notifications as the ride goes on. */
function rateDrop(counts: number[]): { from: number; to: number } | undefined {
  // Minutes with no notification at all are drop-outs, already reported as such.
  const active = counts.filter((c) => c > 0);
  const third = Math.floor(active.length / 3);
  if (third < 3) return undefined;
  const from = medianOf(active.slice(0, third));
  const to = medianOf(active.slice(-third));
  return to <= from * 0.8 ? { from, to } : undefined;
}

function finish(a: Acc): SensorReport {
  const sorted = [...a.counts].sort((x, y) => x - y);
  const drop = rateDrop(a.counts);
  const dropouts = [...a.dropouts].sort((x, y) => x.startMs - y.startMs);
  const report: SensorReport = {
    sensor: a.sensor,
    ...(a.deviceName !== undefined && { deviceName: a.deviceName }),
    ...(a.deviceId !== undefined && { deviceId: a.deviceId }),
    dropouts,
    linkLosses: a.linkLosses,
    contactLosses: a.contactLosses,
    ...(a.contactSupported !== undefined && { contactSupported: a.contactSupported }),
    minutes: a.counts.length,
    ...(sorted.length > 0 && { medianPerMinute: sorted[Math.floor(sorted.length / 2)] }),
    ...(a.longestGapMs !== undefined && { longestGapMs: a.longestGapMs }),
    ...(drop && { rateDrop: drop }),
    verdict: "",
  };
  report.verdict = verdict(report);
  return report;
}

/** One line that tells a link problem from a battery or contact problem. */
export function verdict(r: SensorReport): string {
  // Cadence pauses when the rider coasts: it does not judge the sensor.
  const dropouts = r.dropouts.filter((d) => d.metric !== "cadence" && d.endedBy !== "closed");
  const losses = r.linkLosses.filter((l) => l.outcome !== "closed");
  const gaveUp = losses.filter((l) => l.outcome === "gave-up").length;
  const rate = r.rateDrop
    ? ` Notifications fell from ${r.rateDrop.from} to ${r.rateDrop.to}/min during the session${r.sensor === "hr" ? ", a sign of a weakening battery" : ""}.`
    : "";
  if (dropouts.length === 0) {
    if (losses.length === 0) return `Clean: no drop-out and no lost connection.${rate}`;
    return `Bluetooth link: the connection dropped ${losses.length} time(s) but came back before the reading went stale. Range or interference, not the sensor.${rate}`;
  }
  const counts = new Map<DropoutCause, number>();
  for (const d of dropouts) counts.set(d.cause, (counts.get(d.cause) ?? 0) + 1);
  // Ties go to the cause listed first: a lost link explains the rest.
  const order: DropoutCause[] = ["link-lost", "poor-contact", "aberrant", "stale-link-up"];
  const top = order.reduce((best, cause) => ((counts.get(cause) ?? 0) > (counts.get(best) ?? 0) ? cause : best));
  const n = counts.get(top) ?? 0;
  const of = `${n} of ${dropouts.length} drop-out(s)`;
  const hr = r.sensor === "hr";
  const main = {
    "link-lost": `Bluetooth link problem: ${of} came with a lost connection${gaveUp ? `, ${gaveUp} never came back by itself` : ""}. Bring the computer or a USB Bluetooth adapter closer to the bike, away from Wi-Fi and USB 3 devices; the battery is not the first suspect.`,
    "poor-contact": `Skin contact problem: ${of} while the strap reported poor contact, the link stayed up. Moisten the electrodes and tighten the strap; wash or replace it if it keeps happening.`,
    aberrant: hr
      ? `Out-of-range heart rate: ${of}, the link stayed up. Usually the strap against the skin (contact, dry electrodes) or electrical interference.`
      : `Out-of-range power: ${of}, the link stayed up. Check the calibration (zero offset) of the sensor.`,
    "stale-link-up": `Sensor went silent with the link up: ${of}. Typical of a weak battery or a sensor falling asleep${hr ? "; replace the strap's battery" : "; check its battery or power supply"}.`,
  }[top];
  const others = order
    .filter((cause) => cause !== top && (counts.get(cause) ?? 0) > 0)
    .map((cause) => `${counts.get(cause)} ${CAUSE_LABEL[cause]}`);
  return `${main}${others.length ? ` Also: ${others.join(", ")}.` : ""}${rate}`;
}

const pad = (n: number) => String(n).padStart(2, "0");
const clock = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
export const duration = (ms: number): string => {
  // Rounded before it is cut in minutes: 119.6 s is 2 min 00 s, not 1 min 60 s.
  const tenths = Math.round(ms / 100);
  if (tenths < 600) return `${(tenths / 10).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ${pad(s % 60)} s` : `${Math.floor(m / 60)} h ${pad(m % 60)} min`;
};

const SENSOR_LABEL: Record<SensorKind, string> = { power: "Power meter / trainer", hr: "Heart rate monitor" };

/** The report as plain text. */
export function formatReport(report: LogReport, title: string): string {
  const out: string[] = [];
  const span = report.firstMs !== undefined && report.lastMs !== undefined
    ? `, ${clock(report.firstMs)} to ${clock(report.lastMs)} (${duration(report.lastMs - report.firstMs)})`
    : "";
  out.push(`Sensor log: ${title}`);
  out.push(`${report.sessions} session(s)${span}, ${report.lines} lines${report.skipped ? `, ${report.skipped} unreadable skipped` : ""}`);
  if (report.sensors.length === 0) out.push("", "No sensor events in this log.");
  for (const s of report.sensors) {
    out.push("", `${SENSOR_LABEL[s.sensor]}${s.deviceName ? ` — ${s.deviceName}` : ""}${s.deviceId ? ` (id ${s.deviceId})` : ""}`);
    if (s.minutes > 0) {
      const fell = s.rateDrop ? ` (fell from ${s.rateDrop.from} to ${s.rateDrop.to}/min)` : "";
      out.push(`  Notifications: median ${s.medianPerMinute}/min over ${s.minutes} min${fell}, longest gap ${duration(s.longestGapMs ?? 0)}`);
    }
    // Cadence also stops when the rider coasts: listed, not counted.
    const counted = s.dropouts.filter((d) => d.metric !== "cadence");
    const cadence = s.dropouts.length - counted.length;
    if (s.dropouts.length === 0) out.push("  Drop-outs: none");
    else {
      const total = counted.reduce((sum, d) => sum + (d.endMs - d.startMs), 0);
      const note = cadence > 0 ? ` (plus ${cadence} cadence gap(s), not counted: cadence also stops when coasting)` : "";
      out.push(`  Drop-outs: ${counted.length}, ${duration(total)} in total${note}`);
      for (const d of s.dropouts) {
        const end = d.recovered ? "" : d.endedBy === "closed" ? " (then disconnected by the rider)" : " (never came back)";
        const raw = d.cause === "aberrant" && d.lastRaw !== undefined ? `, last value ${d.lastRaw}` : "";
        out.push(`    ${clock(d.startMs)}  ${duration(d.endMs - d.startMs).padStart(10)}  ${d.metric.padEnd(7)}  ${CAUSE_LABEL[d.cause]}${raw}${end}`);
      }
    }
    const losses = s.linkLosses.filter((l) => l.outcome !== "closed");
    if (losses.length === 0) out.push("  Connection losses: none");
    else {
      out.push(`  Connection losses: ${losses.length}`);
      for (const l of losses) {
        const took = l.endMs !== undefined ? duration(l.endMs - l.startMs) : "?";
        const what = {
          reconnected: `reconnected after ${took} (attempt ${l.attempts})`,
          "gave-up": `not reconnected: gave up after ${l.attempts} attempt(s), ${took}`,
          "session-end": `still lost when the session ended (${took})`,
          closed: `closed by the rider after ${took}`,
        }[l.outcome];
        out.push(`    ${clock(l.startMs)}  ${what}`);
      }
      const back = losses.filter((l) => l.outcome === "reconnected" && l.endMs !== undefined).map((l) => (l.endMs as number) - l.startMs).sort((x, y) => x - y);
      if (back.length > 0) out.push(`    reconnection time: median ${duration(back[Math.floor(back.length / 2)] as number)}, longest ${duration(back[back.length - 1] as number)}`);
    }
    if (s.sensor === "hr") {
      out.push(
        s.contactSupported === false
          ? "  Skin contact: not reported by this strap"
          : `  Skin contact: ${s.contactLosses === 0 ? "never reported poor" : `reported poor ${s.contactLosses} time(s)`}`,
      );
    }
    out.push(`  Verdict: ${s.verdict}`);
  }
  return out.join("\n");
}
