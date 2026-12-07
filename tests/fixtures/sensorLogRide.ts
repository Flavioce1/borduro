import { formatLine } from "../../app/main/sensorLogFile";
import { SensorEventShaper } from "../../src/sensors/sensorLog";

/**
 * A made-up 30-minute ride written through the real shaper and line format, with one drop-out of each kind:
 * - heart rate: link lost and back on the second attempt (5:00), poor skin contact twice with 0 bpm (10:00, 15:00),
 *   silence with the link up (20:00);
 * - power: link lost at 25:00, five failed attempts, never back.
 */
export const RIDE_START_MS = Date.UTC(2026, 11, 7, 9, 0, 0);
const DURATION_S = 30 * 60;

export function syntheticRideLog(startMs = RIDE_START_MS): string {
  const appStartMs = startMs - 5000;
  const lines: string[] = [
    JSON.stringify({ t: new Date(startMs).toISOString(), ms: 5000, type: "session-start", appStart: new Date(appStartMs).toISOString(), app: "0.1.0", platform: "darwin", arch: "arm64" }),
  ];
  const shaper = new SensorEventShaper((event) => lines.push(formatLine(event, appStartMs)));
  const at = (s: number) => startMs + s * 1000;
  shaper.link("hr", { kind: "connected", deviceId: "hr-strap-id", deviceName: "HR strap" }, at(0));
  shaper.link("power", { kind: "connected", deviceId: "trainer-id", deviceName: "Smart trainer" }, at(0));

  const hrSilent = (s: number) => (s >= 300 && s < 310) || (s >= 1200 && s < 1212);
  const poorContact = (s: number) => (s >= 600 && s < 612) || (s >= 900 && s < 908);
  for (let s = 0; s < DURATION_S; s++) {
    shaper.tick(at(s));
    // Heart-rate link: lost at 5:06, attempt 1 fails, attempt 2 succeeds.
    if (s === 306) shaper.link("hr", { kind: "disconnected" }, at(s));
    if (s === 307) shaper.link("hr", { kind: "reconnect-attempt", attempt: 1 }, at(s));
    if (s === 308) shaper.link("hr", { kind: "reconnect-failed", attempt: 1, error: "GATT Server is disconnected." }, at(s));
    if (s === 309) {
      shaper.link("hr", { kind: "reconnect-attempt", attempt: 2 }, at(s));
      shaper.link("hr", { kind: "reconnected", attempt: 2 }, at(s));
    }
    if (!hrSilent(s)) {
      const t = at(s) + 400;
      shaper.contact(!poorContact(s), t);
      shaper.value("hr", poorContact(s) ? 0 : Math.round(140 + 8 * Math.sin(s / 90)), t);
    }
    // Power: values stop at 25:00, the link drops at 25:06 and never comes back.
    if (s === 1506) shaper.link("power", { kind: "disconnected" }, at(s));
    const attempts = [1507, 1509, 1512, 1516, 1521];
    const attempt = attempts.indexOf(s) + 1;
    if (attempt > 0) {
      shaper.link("power", { kind: "reconnect-attempt", attempt }, at(s));
      shaper.link("power", { kind: "reconnect-failed", attempt, error: "Connection attempt failed." }, at(s) + 300);
      if (attempt === attempts.length) shaper.link("power", { kind: "gave-up", attempts: attempt }, at(s) + 300);
    }
    if (s < 1500) {
      const t = at(s) + 700;
      shaper.value("power", Math.round(210 + 40 * Math.sin(s / 30)), t);
      shaper.value("cadence", 88 + (s % 5), t);
    }
  }
  shaper.flush(at(DURATION_S));
  return `${lines.join("\n")}\n`;
}
