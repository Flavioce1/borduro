import { LiveReadings, type Metric } from "../../../../src/sensors/liveReadings";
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
export const links: Record<SensorKind, { state: LinkState; handle?: SensorHandle }> = {
  power: { state: "idle" },
  hr: { state: "idle" },
};
export const sensorLog: string[] = [];

const changed = () => stateListeners.forEach((cb) => cb());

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
  liveReadings.set(metric, value, Date.now());
  const tS = performance.now() / 1000;
  valueListeners.forEach((cb) => cb(metric, value, tS));
}

export async function connect(kind: SensorKind): Promise<void> {
  links[kind] = { state: "searching" };
  changed();
  window.coach.expectBle(kind);
  try {
    const handle = await connectSensor(kind, {
      onValue: push,
      onLog: (m) => {
        sensorLog.unshift(m);
        changed();
      },
      onState: (state) => {
        links[kind] = { ...links[kind], state };
        changed();
      },
    });
    links[kind] = { state: "connected", handle };
  } catch (e) {
    sensorLog.unshift(t("Could not connect: {error}", { error: e instanceof Error ? e.message : String(e) }));
    links[kind] = { state: "idle" };
  }
  changed();
}

export function disconnect(kind: SensorKind): void {
  links[kind].handle?.disconnect();
  links[kind] = { state: "idle" };
  changed();
}
