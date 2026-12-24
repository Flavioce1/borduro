import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatLine, logFileName, SensorLogWriter } from "../app/main/sensorLogFile";
import { sanitizeEvent, SensorEventShaper, type SensorLogEvent } from "../src/sensors/sensorLog";
import { analyseLog, formatReport, parseLog, verdict, type SensorReport } from "../src/sensors/sensorLogReport";
import { RIDE_START_MS, syntheticRideLog } from "./fixtures/sensorLogRide";

/** A whole minute, so that minute windows start where the test starts. */
const T0 = 1_800_000_000_000;

function recorder() {
  const events: SensorLogEvent[] = [];
  return { events, shaper: new SensorEventShaper((e) => events.push(e)) };
}
const ofType = <T extends SensorLogEvent["type"]>(events: SensorLogEvent[], type: T) =>
  events.filter((e): e is Extract<SensorLogEvent, { type: T }> => e.type === type);

describe("SensorEventShaper: status changes", () => {
  it("logs a status only when it changes, with the age and last value", () => {
    const { events, shaper } = recorder();
    shaper.link("hr", { kind: "connected", deviceId: "id-1", deviceName: "Strap" }, T0);
    // 20 s of readings once a second, ticks in between: one change, missing → ok.
    for (let s = 0; s < 20; s++) {
      shaper.tick(T0 + s * 1000);
      shaper.value("hr", 130, T0 + s * 1000 + 500);
    }
    expect(ofType(events, "status").map((e) => `${e.from}>${e.to}`)).toEqual(["missing>ok"]);

    // Silence: stale once (after 5 s), however many ticks follow.
    for (let s = 20; s < 30; s++) shaper.tick(T0 + s * 1000);
    const stale = ofType(events, "status")[1];
    expect(stale).toMatchObject({ from: "ok", to: "stale", metric: "hr", sensor: "hr", lastRaw: 130 });
    expect(stale!.ageMs).toBeGreaterThan(5000);
    expect(ofType(events, "status")).toHaveLength(2);

    // Back, with the length of the gap.
    shaper.value("hr", 131, T0 + 30_000);
    expect(ofType(events, "status")[2]).toMatchObject({ from: "stale", to: "ok", gapMs: 10_500 });

    // Out-of-range values: one change, not one per value.
    shaper.value("hr", 0, T0 + 31_000);
    shaper.value("hr", 0, T0 + 32_000);
    shaper.value("hr", 132, T0 + 33_000);
    expect(ofType(events, "status").slice(3).map((e) => `${e.from}>${e.to}:${e.lastRaw}`)).toEqual(["ok>aberrant:0", "aberrant>ok:132"]);
  });

  it("logs the skin-contact flag on change only", () => {
    const { events, shaper } = recorder();
    for (const [i, flag] of [true, true, true, false, false, true, true].entries()) shaper.contact(flag, T0 + i * 1000);
    expect(ofType(events, "contact").map((e) => `${e.from}>${e.to}`)).toEqual(["null>true", "true>false", "false>true"]);
    // A strap without the flag says so once.
    const other = recorder();
    other.shaper.contact(undefined, T0);
    other.shaper.contact(undefined, T0 + 1000);
    expect(ofType(other.events, "contact")).toEqual([{ type: "contact", atMs: T0, sensor: "hr", from: null, to: null }]);
  });

  it("times reconnections from the drop and stops a closed sensor's lines", () => {
    const { events, shaper } = recorder();
    shaper.link("power", { kind: "connected", deviceId: "id-2", deviceName: "Trainer" }, T0);
    shaper.value("power", 200, T0 + 100);
    shaper.link("power", { kind: "disconnected" }, T0 + 1000);
    shaper.link("power", { kind: "reconnect-attempt", attempt: 1 }, T0 + 2000);
    shaper.link("power", { kind: "reconnected", attempt: 1 }, T0 + 2600);
    expect(events.find((e) => e.type === "disconnected")).toMatchObject({ deviceId: "id-2", deviceName: "Trainer" });
    expect(events.find((e) => e.type === "reconnected")).toMatchObject({ attempt: 1, afterMs: 1600 });

    shaper.link("power", { kind: "closed" }, T0 + 3000);
    const count = events.length;
    for (let s = 4; s < 200; s++) shaper.tick(T0 + s * 1000);
    // No stale status, no minute line after the rider closed the sensor.
    expect(events.length).toBe(count);
  });
});

describe("SensorEventShaper: one line per minute", () => {
  it("counts notifications, the longest gap and min/median/max", () => {
    const { events, shaper } = recorder();
    const times = [0, 1, 2, 3, 7, 8, 9].map((s) => T0 + s * 1000);
    [100, 300, 200, 250, 150, 210, 190].forEach((w, i) => shaper.value("power", w, times[i]!));
    expect(ofType(events, "minute")).toHaveLength(0);
    // The next minute starts: the first one is written.
    shaper.value("power", 220, T0 + 60_000);
    expect(ofType(events, "minute")).toEqual([
      { type: "minute", atMs: T0 + 60_000, sensor: "power", metric: "power", startMs: T0, count: 7, maxGapMs: 51_000, min: 100, median: 200, max: 300 },
    ]);
  });

  it("writes silent minutes with a count of 0 while the sensor is connected", () => {
    const { events, shaper } = recorder();
    shaper.link("hr", { kind: "connected", deviceId: "id", deviceName: "Strap" }, T0);
    for (let s = 0; s < 30; s++) shaper.value("hr", 120 + (s % 3), T0 + s * 1000);
    // Silent from 0:30 to 3:00.
    for (let s = 30; s <= 180; s++) shaper.tick(T0 + s * 1000);
    const minutes = ofType(events, "minute");
    expect(minutes.map((m) => m.count)).toEqual([30, 0, 0]);
    expect(minutes[0]).toMatchObject({ min: 120, median: 121, max: 122, maxGapMs: 31_000 });
    expect(minutes[2]!.maxGapMs).toBe(151_000);
    expect(minutes[2]).not.toHaveProperty("median");
  });
});

describe("sanitizeEvent", () => {
  it("keeps known fields only and rejects malformed events", () => {
    expect(sanitizeEvent({ type: "connected", atMs: T0, sensor: "hr", deviceName: "x".repeat(500), extra: "no" })).toEqual({
      type: "connected",
      atMs: T0,
      sensor: "hr",
      deviceName: "x".repeat(200),
    });
    expect(sanitizeEvent({ type: "status", atMs: T0, sensor: "hr", metric: "power", from: "ok", to: "stale" })).toBeUndefined();
    expect(sanitizeEvent({ type: "rm -rf", atMs: T0, sensor: "hr" })).toBeUndefined();
    expect(sanitizeEvent({ type: "connected", atMs: "now", sensor: "hr" })).toBeUndefined();
    expect(sanitizeEvent(null)).toBeUndefined();
  });
});

describe("SensorLogWriter", () => {
  let dir: string;
  beforeEach(async () => {
    dir = path.join(await fs.mkdtemp(path.join(os.tmpdir(), "sensor-log-")), "logs");
  });
  afterEach(async () => {
    await fs.rm(path.dirname(dir), { recursive: true, force: true });
  });

  const event = (atMs: number, i = 0): SensorLogEvent => ({ type: "status", atMs, sensor: "hr", metric: "hr", from: "ok", to: "stale", ageMs: 5000 + i, lastRaw: 130 });
  const readLines = async (file: string) => (await fs.readFile(file, "utf8")).trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);

  it("appends JSON lines with ISO time and app time, and marks each session start", async () => {
    const now = T0 + 90_000;
    const first = new SensorLogWriter({ dir, appStartMs: T0, now: () => now, session: { app: "0.1.0" } });
    expect(first.write(event(now))).toBe(true);
    expect(first.write({ type: "nonsense" })).toBe(false);
    expect(first.pending).toBe(true);
    await first.flush();
    expect(first.pending).toBe(false);
    // The app restarts: same day, same file, a second session.
    const second = new SensorLogWriter({ dir, appStartMs: now, now: () => now + 1000 });
    second.write(event(now + 1000));
    await second.flush();

    const file = path.join(dir, logFileName(now));
    const lines = await readLines(file);
    expect(lines.map((l) => l.type)).toEqual(["session-start", "status", "session-start", "status"]);
    expect(lines[0]).toMatchObject({ app: "0.1.0", appStart: new Date(T0).toISOString() });
    expect(lines[1]).toEqual({ t: new Date(now).toISOString(), ms: 90_000, type: "status", sensor: "hr", metric: "hr", from: "ok", to: "stale", ageMs: 5000, lastRaw: 130 });
    expect(lines[3]).toMatchObject({ ms: 1000 });
    expect(await second.revealPath()).toBe(file);
  });

  it("caps a file and says so once", async () => {
    const writer = new SensorLogWriter({ dir, appStartMs: T0, now: () => T0, maxFileBytes: 1000 });
    for (let i = 0; i < 50; i++) writer.write(event(T0, i));
    await writer.flush();
    for (let i = 0; i < 50; i++) writer.write(event(T0, i));
    await writer.flush();
    const file = path.join(dir, logFileName(T0));
    const lines = await readLines(file);
    expect(lines.filter((l) => l.type === "capped")).toHaveLength(1);
    expect(lines[lines.length - 1]!.type).toBe("capped");
    expect((await fs.stat(file)).size).toBeLessThan(1000 + 200);
    // A later session does not add to a full file.
    const later = new SensorLogWriter({ dir, appStartMs: T0, now: () => T0, maxFileBytes: 1000 });
    later.write(event(T0));
    await later.flush();
    expect(await readLines(file)).toHaveLength(lines.length);
  });

  it("deletes log files older than the kept days, and only those", async () => {
    await fs.mkdir(dir, { recursive: true });
    const day = 24 * 3600_000;
    const old = logFileName(T0 - 40 * day);
    const recent = logFileName(T0 - 10 * day);
    for (const name of [old, recent, "notes.txt"]) await fs.writeFile(path.join(dir, name), "{}\n");
    const writer = new SensorLogWriter({ dir, appStartMs: T0, now: () => T0, keepDays: 30 });
    writer.write(event(T0));
    await writer.flush();
    expect((await fs.readdir(dir)).sort()).toEqual([logFileName(T0), recent, "notes.txt"].sort());
  });

  it("formats a minute with an ISO start", () => {
    const line = JSON.parse(formatLine({ type: "minute", atMs: T0 + 60_000, sensor: "hr", metric: "hr", startMs: T0, count: 58, maxGapMs: 1800, min: 120, median: 131, max: 150 }, T0));
    expect(line).toEqual({ t: new Date(T0 + 60_000).toISOString(), ms: 60_000, type: "minute", start: new Date(T0).toISOString(), sensor: "hr", metric: "hr", count: 58, maxGapMs: 1800, min: 120, median: 131, max: 150 });
  });
});

describe("sensor log report", () => {
  const report = analyseLog(parseLog(syntheticRideLog()));
  const hr = report.sensors.find((s) => s.sensor === "hr")!;
  const power = report.sensors.find((s) => s.sensor === "power")!;

  it("classifies each heart-rate drop-out", () => {
    expect(report.sessions).toBe(1);
    expect(hr.deviceName).toBe("HR strap");
    expect(hr.dropouts.map((d) => [Math.round((d.startMs - RIDE_START_MS) / 1000), Math.round((d.endMs - d.startMs) / 1000), d.cause])).toEqual([
      [299, 11, "link-lost"],
      [600, 12, "poor-contact"],
      [900, 8, "poor-contact"],
      [1199, 13, "stale-link-up"],
    ]);
    expect(hr.linkLosses).toEqual([{ startMs: RIDE_START_MS + 306_000, endMs: RIDE_START_MS + 309_000, outcome: "reconnected", attempts: 2 }]);
    expect(hr.contactLosses).toBe(2);
    expect(hr.verdict).toMatch(/^Skin contact problem: 2 of 4 drop-out/);
    expect(hr.verdict).toContain("Also: 1 link lost, 1 stale, link up.");
  });

  it("reports a link that never came back", () => {
    expect(power.dropouts.map((d) => [d.metric, d.cause, d.recovered])).toEqual([
      ["power", "link-lost", false],
      ["cadence", "link-lost", false],
    ]);
    expect(power.linkLosses).toMatchObject([{ outcome: "gave-up", attempts: 5 }]);
    expect(power.verdict).toMatch(/^Bluetooth link problem: 1 of 1 drop-out\(s\) came with a lost connection, 1 never came back by itself/);
  });

  it("prints every sensor with its verdict", () => {
    const text = formatReport(report, "synthetic");
    expect(text).toContain("Heart rate monitor — HR strap (id hr-strap-id)");
    expect(text).toContain("reconnected after 3.0 s (attempt 2)");
    expect(text).toContain("not reconnected: gave up after 5 attempt(s)");
    expect(text.match(/Verdict:/g)).toHaveLength(2);
  });

  it("tells a weak battery from a link problem", () => {
    const base: SensorReport = { sensor: "hr", dropouts: [], linkLosses: [], contactLosses: 0, minutes: 60, verdict: "" };
    const silent = (startMs: number) => ({ metric: "hr" as const, startMs, endMs: startMs + 10_000, recovered: true, cause: "stale-link-up" as const });
    expect(verdict({ ...base, dropouts: [silent(0), silent(60_000), silent(120_000)], rateDrop: { from: 60, to: 41 } })).toBe(
      "Sensor went silent with the link up: 3 of 3 drop-out(s). Typical of a weak battery or a sensor falling asleep; replace the strap's battery. Notifications fell from 60 to 41/min during the session, a sign of a weakening battery.",
    );
    expect(verdict({ ...base, linkLosses: [{ startMs: 0, endMs: 2000, outcome: "reconnected", attempts: 1 }] })).toMatch(/^Bluetooth link: the connection dropped 1 time/);
    expect(verdict(base)).toBe("Clean: no drop-out and no lost connection.");
  });

  it("skips unreadable lines and splits sessions", () => {
    const one = syntheticRideLog(RIDE_START_MS);
    const two = syntheticRideLog(RIDE_START_MS + 3 * 3600_000);
    const parsed = parseLog(`${one}not json\n{"type":"status"}\n${two}`);
    expect(parsed.skipped).toBe(2);
    const both = analyseLog(parsed);
    expect(both.sessions).toBe(2);
    expect(both.sensors.find((s) => s.sensor === "hr")!.dropouts).toHaveLength(8);
    // The trainer lost in the first session is closed at its end, not carried into the second.
    expect(both.sensors.find((s) => s.sensor === "power")!.dropouts.filter((d) => d.metric === "power").map((d) => d.endedBy)).toEqual(["session-end", "session-end"]);
  });
});

describe("a connected sensor that sends nothing", () => {
  it("is logged as silent, and reported as a stale reading rather than a lost link", () => {
    const events: SensorLogEvent[] = [];
    const s = new SensorEventShaper((e) => events.push(e));
    const at = Date.UTC(2026, 11, 24, 10);
    s.link("hr", { kind: "connected", deviceId: "h", deviceName: "Strap" }, at);
    s.value("hr", 140, at + 1000);
    s.tick(at + 7000);
    s.link("hr", { kind: "silent" }, at + 31_000);
    s.link("hr", { kind: "reconnect-attempt", attempt: 1 }, at + 32_000);
    s.link("hr", { kind: "reconnected", attempt: 1 }, at + 33_000);
    s.value("hr", 141, at + 34_000);

    expect(events.map((e) => sanitizeEvent(e)?.type)).toContain("silent");
    expect(events.find((e) => e.type === "reconnected")).toMatchObject({ afterMs: 2000 });
    const report = analyseLog(parseLog(events.map((e) => formatLine(e, at)).join("\n")));
    expect(report.sensors[0]?.linkLosses).toEqual([]);
    expect(report.sensors[0]?.dropouts.map((d) => d.cause)).toEqual(["stale-link-up"]);
  });
});
