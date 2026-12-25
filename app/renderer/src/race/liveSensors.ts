import { inRange, LiveReadings, type Metric } from "../../../../src/sensors/liveReadings";
import type { FitnessMachineStatus } from "../../../../src/sensors/fitnessMachineStatus";
import { SENSOR_OF, SensorEventShaper, type LinkEvent } from "../../../../src/sensors/sensorLog";
import { TrainerStatusLog } from "../../../../src/sensors/trainerGrade";
import type { BleDeviceChoice } from "../../../shared/api";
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
/** `problem`: why the last attempt to connect failed, until the next one. `silent`: connected, but no data arrives. */
export const links: Record<SensorKind, { state: LinkState; handle?: SensorHandle; problem?: string; silent?: boolean }> = {
  power: { state: "idle" },
  hr: { state: "idle" },
};
/** On-screen log, latest first. */
export const sensorLog: string[] = [];
const MAX_LOG_LINES = 200;

/** A fault repeated at every notification (several a second) is written once. */
function note(message: string) {
  if (sensorLog[0] === message) return;
  sensorLog.unshift(message);
  sensorLog.length = Math.min(sensorLog.length, MAX_LOG_LINES);
  changed();
}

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
  // One implausible value does not hide the good one just before it, nor the one of another source.
  if (inRange(metric, value) || liveReadings.get(metric, now).status !== "ok") liveReadings.set(metric, value, now);
  shaper.value(metric, value, now);
  const tS = performance.now() / 1000;
  valueListeners.forEach((cb) => cb(metric, value, tS));
}

/** Chromium looks for a minute, then stops without a word: a sensor that wakes up later would never be listed. */
const SEARCH_MS = 60_000;
/** The sensors listed by the search in progress, once its list is open. Kept here: the rider may change screen meanwhile. */
export let sensorsFound: BleDeviceChoice[] | undefined;
/** Who ended the search: the rider closed its list, or its time ran out. */
let searchEndedBy: "rider" | "time" | undefined;

/** Ends the search in progress. */
export function endSearch(by: "rider" | "time" = "rider"): void {
  searchEndedBy = by;
  window.coach.chooseBleDevice("");
}

/** What to tell the rider when a sensor does not connect; nothing when they closed the list themselves. */
function connectProblem(error: unknown): string | undefined {
  const message = error instanceof Error ? error.message : String(error);
  // The plain errors are written for the rider; the browser's own, in English, have a name (NotFoundError, TypeError).
  if (error instanceof Error && error.name === "Error") return message;
  if (/chooser/i.test(message)) {
    if (searchEndedBy === "rider") return undefined;
    if (searchEndedBy === "time") return t("No sensor found. Wake it up, check that no other app, phone or bike computer is connected to it, then press Connect again.");
    // Nobody closed the list: Electron answers this way when Bluetooth is switched off.
    return t("Bluetooth is off or missing on this computer.");
  }
  if (/denied/i.test(message)) return t("Borduro is not allowed to use Bluetooth. On a Mac, allow it in System Settings → Privacy & Security → Bluetooth, then restart Borduro.");
  if (/adapter|not available|disabled/i.test(message)) return t("Bluetooth is off or missing on this computer.");
  return t("The sensor did not answer. Wake it up, check that no other app is using it, then try again.");
}

export async function connect(kind: SensorKind): Promise<void> {
  if (links.power.state === "searching" || links.hr.state === "searching") return;
  links[kind] = { state: "searching" };
  searchEndedBy = undefined;
  changed();
  window.coach.expectBle(kind);
  const stopListening = window.coach.onBleDevices((devices) => {
    sensorsFound = devices;
    changed();
  });
  const timeUp = setTimeout(() => {
    if (!sensorsFound?.length) endSearch("time");
  }, SEARCH_MS);
  startSensorLog();
  try {
    const handle = await connectSensor(kind, {
      onValue: push,
      onLink: (event) => logLink(kind, event),
      onContact: (contact) => shaper.contact(contact, Date.now()),
      onLog: note,
      onSilent: (silent) => {
        links[kind] = { ...links[kind], silent };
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
    logLink(kind, { kind: "connect-failed", error: e instanceof Error ? e.message : String(e) });
    const problem = connectProblem(e);
    if (problem) note(t("Could not connect: {error}", { error: problem }));
    links[kind] = { state: "idle", ...(problem && { problem }) };
  } finally {
    clearTimeout(timeUp);
    stopListening();
    sensorsFound = undefined;
  }
  changed();
}

export function disconnect(kind: SensorKind): void {
  if (links[kind].handle) logLink(kind, { kind: "closed" });
  links[kind].handle?.disconnect();
  links[kind] = { state: "idle" };
  // Disconnected by the rider: no data, not a lost signal.
  for (const metric of ["power", "cadence", "hr"] as const) if (SENSOR_OF[metric] === kind) liveReadings.clear(metric);
  if (kind === "power") trainerStatusLink = "idle";
  changed();
}
