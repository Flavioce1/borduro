import { LiveReadings, type Metric } from "../../../../src/sensors/liveReadings";
import type { FitnessMachineStatus } from "../../../../src/sensors/fitnessMachineStatus";
import { SensorEventShaper, type LinkEvent } from "../../../../src/sensors/sensorLog";
import { TrainerStatusLog } from "../../../../src/sensors/trainerGrade";
import { t } from "../../../shared/i18n";
import { connectSensor, type SensorHandle, type SensorKind } from "../ble/sensors";

/**
 * Bluetooth sensors shared by every screen: connected before the race,
 * they stay connected during it.
 */
export const liveReadings = new LiveReadings();

type ValueListener = (metric: Metric, value: number, tS: number) => void;
const valueListeners = new Set<ValueListener>();
const stateListeners = new Set<() => void>();

export type LinkState = "idle" | "searching" | "connected" | "reconnecting" | "lost";
/** `problem`: why the last attempt to connect failed, until the next one. */
export const links: Record<SensorKind, { state: LinkState; handle?: SensorHandle; problem?: string }> = {
  power: { state: "idle" },
  hr: { state: "idle" },
};
export const sensorLog: string[] = [];

/** Status notifications of the smart trainer (grade sent by the game), when it shares them. */
export const trainerStatus = new TrainerStatusLog();
/** "idle" until a power sensor connects; then whether the trainer accepted the status subscription. */
export let trainerStatusLink: "idle" | "subscribed" | "unavailable" = "idle";
type StatusListener = (status: FitnessMachineStatus, atMs: number) => void;
const statusListeners = new Set<StatusListener>();

/** Receives every trainer status notification (wall-clock time, ms). */
export function onTrainerStatus(cb: StatusListener): () => void {
  statusListeners.add(cb);
  return () => statusListeners.delete(cb);
}

const changed = () => stateListeners.forEach((cb) => cb());

/**
 * Sensor log file: link events, status changes, contact changes and one line per metric per minute go to the main
 * process, which appends them to userData/logs (fire and forget, the race never waits on it).
 */
const shaper = new SensorEventShaper((event) => window.coach.logSensorEvent(event));
let shaperTimer: ReturnType<typeof setInterval> | undefined;
function startSensorLog() {
  if (shaperTimer) return;
  // Once a second, so that a reading going stale is noticed even though nothing arrives.
  shaperTimer = setInterval(() => shaper.tick(Date.now()), 1000);
  window.addEventListener("pagehide", () => shaper.flush(Date.now()));
}
const logLink = (kind: SensorKind, event: LinkEvent) => shaper.link(kind, event, Date.now());

/** Notifies when a sensor's link state changes. */
export function onLinksChange(cb: () => void): () => void {
  stateListeners.add(cb);
  return () => stateListeners.delete(cb);
}

/** Receives every reading with its timestamp (seconds, monotonic clock). */
export function onValue(cb: ValueListener): () => void {
  valueListeners.add(cb);
  return () => valueListeners.delete(cb);
}

/** Shorthand: power readings only. */
export function onPower(cb: (power: number, tS: number) => void): () => void {
  return onValue((metric, value, tS) => {
    if (metric === "power") cb(value, tS);
  });
}

function push(metric: Metric, value: number) {
  const now = Date.now();
  liveReadings.set(metric, value, now);
  shaper.value(metric, value, now);
  const tS = performance.now() / 1000;
  valueListeners.forEach((cb) => cb(metric, value, tS));
}

/** What to tell the rider when a sensor does not connect; nothing when they closed the list themselves. */
function connectProblem(error: unknown): string | undefined {
  const message = error instanceof Error ? error.message : String(error);
  // The browser's own errors (in English) are DOMExceptions; the others are already written for the rider.
  if (!(error instanceof DOMException)) return message;
  if (/cancel/i.test(message)) return undefined;
  if (/adapter|not available|disabled/i.test(message)) return t("Bluetooth is off or missing on this computer.");
  return t("The sensor did not answer. Wake it up, check that no other app is using it, then try again.");
}

export async function connect(kind: SensorKind): Promise<void> {
  if (links.power.state === "searching" || links.hr.state === "searching") return;
  links[kind] = { state: "searching" };
  changed();
  window.coach.expectBle(kind);
  startSensorLog();
  try {
    const handle = await connectSensor(kind, {
      onValue: push,
      onLink: (event) => logLink(kind, event),
      onContact: (contact) => shaper.contact(contact, Date.now()),
      onLog: (m) => {
        sensorLog.unshift(m);
        changed();
      },
      onState: (state) => {
        links[kind] = { ...links[kind], state };
        changed();
      },
      onTrainerStatus: (status) => {
        const atMs = Date.now();
        trainerStatus.onStatus(status, atMs);
        statusListeners.forEach((cb) => cb(status, atMs));
      },
      onTrainerStatusLink: (link) => {
        trainerStatusLink = link;
        changed();
      },
    });
    links[kind] = { state: "connected", handle };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    logLink(kind, { kind: "connect-failed", error });
    sensorLog.unshift(t("Could not connect: {error}", { error }));
    const problem = connectProblem(e);
    links[kind] = { state: "idle", ...(problem && { problem }) };
  }
  changed();
}

export function disconnect(kind: SensorKind): void {
  if (links[kind].handle) logLink(kind, { kind: "closed" });
  links[kind].handle?.disconnect();
  links[kind] = { state: "idle" };
  if (kind === "power") trainerStatusLink = "idle";
  changed();
}
