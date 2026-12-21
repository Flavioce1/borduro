import { CadenceFromCrank, parseCyclingPower } from "../../../../src/sensors/cyclingPower";
import { FITNESS_MACHINE_STATUS_UUID, parseFitnessMachineStatus, type FitnessMachineStatus } from "../../../../src/sensors/fitnessMachineStatus";
import { parseHeartRate } from "../../../../src/sensors/heartRate";
import { parseIndoorBikeData } from "../../../../src/sensors/indoorBike";
import type { Metric } from "../../../../src/sensors/liveReadings";
import type { LinkEvent, SensorKind } from "../../../../src/sensors/sensorLog";
import { t } from "../../../shared/i18n";

/**
 * Sensor connections over Web Bluetooth (a browser standard, built into Electron).
 * Open profiles only: Cycling Power, Fitness Machine (smart trainer), Heart Rate.
 * Read-only: no command is ever sent, so the game is never disturbed (subscribing to notifications only
 * configures this app's own link).
 */

export type { SensorKind };

export interface SensorEvents {
  onValue(metric: Metric, value: number): void;
  onLog(message: string): void;
  onState(state: "connected" | "reconnecting" | "lost"): void;
  /** Connection, drop and reconnection events, for the sensor log file (onLog is the text shown on screen). */
  onLink?(event: LinkEvent): void;
  /** Skin-contact flag of each heart-rate notification (undefined when the strap does not report it). */
  onContact?(contact: boolean | undefined): void;
  /** Fitness Machine Status notifications from a smart trainer (e.g. the grade the game sends it). */
  onTrainerStatus?(status: FitnessMachineStatus): void;
  /** Whether the trainer lets this app subscribe to its status. */
  onTrainerStatusLink?(link: "subscribed" | "unavailable"): void;
}

export interface SensorHandle {
  name: string;
  disconnect(): void;
}

const FILTERS: Record<SensorKind, BluetoothLEScanFilter[]> = {
  power: [{ services: ["cycling_power"] }, { services: ["fitness_machine"] }],
  hr: [{ services: ["heart_rate"] }],
};

const RECONNECT_TRIES = 5;
const RECONNECT_SLOW_MS = 10_000;

export async function connectSensor(kind: SensorKind, events: SensorEvents): Promise<SensorHandle> {
  const device = await navigator.bluetooth.requestDevice({
    filters: FILTERS[kind],
    optionalServices: ["cycling_power", "fitness_machine", "heart_rate"],
  });
  const name = device.name ?? t("Unnamed sensor");
  let wanted = true;
  let reconnecting = false;
  let cancelWait: (() => void) | undefined;

  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        cancelWait = undefined;
        resolve();
      }, ms);
      cancelWait = () => {
        clearTimeout(timer);
        cancelWait = undefined;
        resolve();
      };
    });

  const subscribe = async (): Promise<boolean> => {
    if (!device.gatt) throw new Error(t("This sensor does not accept connections."));
    const server = await device.gatt.connect();
    if (!wanted) {
      device.gatt.disconnect();
      return false;
    }
    if (kind === "hr") await subscribeHeartRate(server, events);
    else await subscribePower(server, events);
    if (!wanted) {
      device.gatt.disconnect();
      return false;
    }
    events.onState("connected");
    return true;
  };

  const onDisconnected = async () => {
    if (!wanted || reconnecting) return;
    reconnecting = true;
    try {
      events.onLink?.({ kind: "disconnected" });
      events.onLog(t("{name}: connection lost", { name }));
      events.onState("reconnecting");
      let lost = false;
      // 5 quick retries (1-5 s), then keep trying every 10 s while the sensor is wanted.
      for (let i = 1; wanted; i++) {
        await wait(i <= RECONNECT_TRIES ? 1000 * i : RECONNECT_SLOW_MS);
        if (!wanted) return;
        events.onLink?.({ kind: "reconnect-attempt", attempt: i });
        try {
          if (!(await subscribe())) return;
          events.onLink?.({ kind: "reconnected", attempt: i });
          events.onLog(t("{name}: reconnected (attempt {attempt})", { name, attempt: i }));
          return;
        } catch (e) {
          if (!wanted) return;
          events.onLink?.({ kind: "reconnect-failed", attempt: i, error: e instanceof Error ? e.message : String(e) });
          events.onLog(t("{name}: reconnection attempt {attempt} failed", { name, attempt: i }));
          if (!lost && i === RECONNECT_TRIES) {
            lost = true;
            events.onLink?.({ kind: "gave-up", attempts: RECONNECT_TRIES });
            events.onState("lost");
          }
        }
      }
    } finally {
      reconnecting = false;
    }
  };

  try {
    await subscribe();
  } catch (e) {
    device.gatt?.disconnect();
    throw e;
  }
  device.addEventListener("gattserverdisconnected", onDisconnected);
  events.onLink?.({ kind: "connected", deviceId: device.id, deviceName: name });
  events.onLog(t("{name}: connected", { name }));
  return {
    name,
    disconnect: () => {
      wanted = false;
      cancelWait?.();
      device.removeEventListener("gattserverdisconnected", onDisconnected);
      device.gatt?.disconnect();
    },
  };
}

async function subscribeHeartRate(server: BluetoothRemoteGATTServer, events: SensorEvents) {
  const service = await server.getPrimaryService("heart_rate");
  const ch = await service.getCharacteristic("heart_rate_measurement");
  // The on-screen log says when contact turns poor, not on every notification.
  let contact: boolean | undefined;
  ch.addEventListener("characteristicvaluechanged", () => {
    if (!ch.value) return;
    try {
      const m = parseHeartRate(ch.value);
      if (m.contact === false && contact !== false) events.onLog(t("Heart rate monitor: poor skin contact"));
      contact = m.contact;
      events.onContact?.(m.contact);
      events.onValue("hr", m.bpm);
    } catch (e) {
      events.onLog(t("Unreadable heart rate data: {error}", { error: String(e) }));
    }
  });
  await ch.startNotifications();
}

async function subscribePower(server: BluetoothRemoteGATTServer, events: SensorEvents) {
  const cadence = new CadenceFromCrank();
  let powerFromCps = false;
  let cadenceFromCps = false;

  // 1. Cycling Power profile (power meters and most smart trainers).
  try {
    const service = await server.getPrimaryService("cycling_power");
    const ch = await service.getCharacteristic("cycling_power_measurement");
    ch.addEventListener("characteristicvaluechanged", () => {
      if (!ch.value) return;
      try {
        const m = parseCyclingPower(ch.value);
        events.onValue("power", m.power);
        if (m.crank) {
          cadenceFromCps = true;
          const rpm = cadence.update(m.crank, performance.now());
          if (rpm !== undefined) events.onValue("cadence", rpm);
        }
      } catch (e) {
        events.onLog(t("Unreadable power data: {error}", { error: String(e) }));
      }
    });
    await ch.startNotifications();
    powerFromCps = true;
    events.onLog(t("Cycling Power profile active"));
  } catch {
    events.onLog(t("No Cycling Power profile on this sensor"));
  }

  // 2. Fitness Machine profile (smart trainer): fills in cadence, or power if needed.
  try {
    const service = await server.getPrimaryService("fitness_machine");
    const ch = await service.getCharacteristic("indoor_bike_data");
    ch.addEventListener("characteristicvaluechanged", () => {
      if (!ch.value) return;
      try {
        const d = parseIndoorBikeData(ch.value);
        if (!powerFromCps && d.power !== undefined) events.onValue("power", d.power);
        if (!cadenceFromCps && d.cadence !== undefined) events.onValue("cadence", d.cadence);
      } catch (e) {
        events.onLog(t("Unreadable trainer data: {error}", { error: String(e) }));
      }
    });
    await ch.startNotifications();
    events.onLog(t("Fitness Machine profile active"));
  } catch {
    if (!powerFromCps) throw new Error(t("This sensor sends neither Cycling Power nor Fitness Machine data."));
  }

  // 3. Fitness Machine Status: the grade the game sends the trainer, if the trainer shares it with a second
  // app. Untested on real hardware (docs/FIELD-TESTS.md): its absence changes nothing else.
  try {
    const service = await server.getPrimaryService("fitness_machine");
    const ch = await service.getCharacteristic(FITNESS_MACHINE_STATUS_UUID);
    ch.addEventListener("characteristicvaluechanged", () => {
      if (!ch.value) return;
      try {
        events.onTrainerStatus?.(parseFitnessMachineStatus(ch.value));
      } catch (e) {
        events.onLog(t("Unreadable trainer status: {error}", { error: String(e) }));
      }
    });
    await ch.startNotifications();
    events.onTrainerStatusLink?.("subscribed");
    events.onLog(t("Trainer status notifications active"));
  } catch {
    events.onTrainerStatusLink?.("unavailable");
  }
}
