import { describe, expect, it } from "vitest";
import { formatLine } from "../app/main/sensorLogFile";
import type { LinkEvent, SensorLogEvent } from "../src/sensors/sensorLog";
import { sanitizeEvent, SensorEventShaper } from "../src/sensors/sensorLog";
import { analyseLog, duration, formatReport, parseLog } from "../src/sensors/sensorLogReport";
import { forSeeds, type Random } from "./fixtures/random";

const T0 = 1_800_000_000_000;

/** A heart-rate strap and a trainer for a while, looked at every second: what was sent, and the log made of it. */
function session(random: Random, seconds: number) {
  const events: SensorLogEvent[] = [];
  const shaper = new SensorEventShaper((e) => events.push(e));
  const startMs = T0 + random.int(0, 90_000);
  const sent: Record<"hr" | "power", number[]> = { hr: [], power: [] };
  const silentUntil = { hr: 0, power: 0 };
  for (const sensor of ["hr", "power"] as const) shaper.link(sensor, { kind: "connected", deviceId: sensor, deviceName: "Sensor" }, startMs);
  for (let s = 0; s < seconds; s++) {
    for (const sensor of ["hr", "power"] as const) {
      if (random.chance(0.01)) silentUntil[sensor] = s + random.pick([2, 4, 7, 20, 200]);
      if (s < silentUntil[sensor]) continue;
      const atMs = startMs + s * 1000 + random.int(0, 900);
      sent[sensor].push(atMs);
      shaper.value(sensor, sensor === "hr" ? random.int(90, 180) : random.int(0, 900), atMs);
    }
    shaper.tick(startMs + s * 1000 + 950);
  }
  const endMs = startMs + seconds * 1000;
  shaper.flush(endMs);
  return { events, sent, startMs, endMs };
}

const asFile = (events: readonly SensorLogEvent[]) => events.map((e) => formatLine(sanitizeEvent(e) as SensorLogEvent, T0)).join("\n");

describe("the sensor log", () => {
  it("counts every notification in its minute, and reports each silence with its length", async () => {
    await forSeeds(120, (random) => {
      const { events, sent, endMs } = session(random, random.pick([30, 200, 900]));
      const minutes = events.filter((e) => e.type === "minute");
      const report = analyseLog(parseLog(asFile(events)));
      for (const sensor of ["hr", "power"] as const) {
        const times = sent[sensor];
        const mine = minutes.filter((m) => m.metric === sensor);
        for (const m of mine) expect(m.count).toBe(times.filter((t) => t >= m.startMs && t < m.startMs + 60_000).length);
        expect(mine.reduce((sum, m) => sum + m.count, 0)).toBe(times.length);

        // Seen by a look every second: a silence hardly longer than the limit can go unnoticed.
        const limitMs = sensor === "hr" ? 5000 : 3000;
        const silences = [...times.slice(1), Infinity].map((t, i) => ({ startMs: times[i] as number, endMs: t }));
        const seen = report.sensors.find((r) => r.sensor === sensor)?.dropouts ?? [];
        for (const d of seen) {
          const silence = silences.find((x) => x.startMs === d.startMs);
          expect(d.recovered ? silence?.endMs : Infinity).toBe(d.recovered ? d.endMs : silence?.endMs);
          expect(d.endMs - d.startMs).toBeGreaterThan(limitMs);
        }
        const long = silences.filter((x) => Math.min(x.endMs, endMs) - x.startMs > limitMs + 1000 && x.startMs !== undefined);
        for (const x of long) expect(seen.some((d) => d.startMs === x.startMs)).toBe(true);
      }
    });
  });

  it("is reported without a made-up number, whatever the links do and however damaged the file", async () => {
    await forSeeds(400, (random) => {
      const events: SensorLogEvent[] = [];
      const shaper = new SensorEventShaper((e) => events.push(e));
      const attempt = random.int(1, 9);
      const links: LinkEvent[] = [
        { kind: "connected", deviceId: random.text(6), deviceName: random.text(10) }, { kind: "disconnected" }, { kind: "silent" }, { kind: "closed" },
        { kind: "reconnect-attempt", attempt }, { kind: "reconnected", attempt }, { kind: "reconnect-failed", attempt, error: random.text(10) },
        { kind: "gave-up", attempts: attempt }, { kind: "connect-failed", error: random.text(10) },
      ];
      let nowMs = T0;
      for (let i = random.int(1, 80); i > 0; i--) {
        nowMs += random.pick([0, 250, 1000, 1000, 6000, 61_000, 3_600_000]);
        const act = random.int(0, 5);
        if (act === 0) shaper.link(random.pick(["hr", "power"]), random.pick(links), nowMs);
        else if (act === 1) shaper.contact(random.pick([true, false, undefined]), nowMs);
        else if (act === 2) shaper.tick(nowMs);
        else shaper.value(random.pick(["hr", "power", "cadence"]), random.chance(0.2) ? random.oddNumber() : random.int(0, 300), nowMs);
      }
      shaper.flush(nowMs);
      const file = asFile(events);
      for (const text of [file, random.damageText(file)]) {
        const parsed = parseLog(text);
        const report = analyseLog(parsed);
        expect(formatReport(report, "ride")).not.toMatch(/NaN|Infinity|undefined|-\d+(\.\d)? (s|min)\b|\b60(\.0)? s\b/);
        if (text === file) {
          expect(parsed.skipped).toBe(0);
          for (const d of report.sensors.flatMap((s) => s.dropouts)) expect(d.endMs).toBeGreaterThanOrEqual(d.startMs);
        }
      }
    });
  });

  it("writes a length of time as a clock would", () => {
    expect(duration(59_970)).toBe("1 min 00 s");
    expect(duration(119_600)).toBe("2 min 00 s");
    expect(duration(3_599_700)).toBe("1 h 00 min");
    expect(duration(12_340)).toBe("12.3 s");
  });
});
