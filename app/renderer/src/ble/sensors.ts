import { parseCyclingPower } from "../../../../src/sensors/cyclingPower";
import { FITNESS_MACHINE_STATUS_UUID, parseFitnessMachineStatus, type FitnessMachineStatus } from "../../../../src/sensors/fitnessMachineStatus";
import { FrozenHeartRate, parseHeartRate } from "../../../../src/sensors/heartRate";
import { parseIndoorBikeData } from "../../../../src/sensors/indoorBike";
import type { Metric } from "../../../../src/sensors/liveReadings";
import { type PowerReadings, PowerSources } from "../../../../src/sensors/powerSources";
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
  /** Connected, but no data arrives (true), then data again (false). */
  onSilent?(silent: boolean): void;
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
/** An attempt to connect that has not finished by then is dropped: the system may otherwise wait for ever. */
const CONNECT_TIMEOUT_MS = 30_000;
/** Connected without a single notification for this long: the rider is told. */
const SILENT_AFTER_MS = 10_000;
/** Still nothing: the link is made again, once per silence (a power meter at rest is silent too). */
const RESTART_AFTER_MS = 30_000;
const SILENCE_CHECK_MS = 1000;

export async function connectSensor(kind: SensorKind, events: SensorEvents): Promise<SensorHandle> {
  const device = await navigator.bluetooth.requestDevice({
    filters: FILTERS[kind],
    optionalServices: ["cycling_power", "fitness_machine", "heart_rate"],
  });
  const name = device.name ?? t("Unnamed sensor");
  let wanted = true;
  let reconnecting = false;
  let cancelWait: (() => void) | undefined;
  /** Number of the current attempt: what an older one still sends or finishes is ignored. */
  let current = 0;
  let lastDataMs = 0;
  let silent = false;
  let restarted = false;
  let silenceTimer: ReturnType<typeof setInterval> | undefined;

  const setSilent = (value: boolean) => {
    if (silent === value) return;
    silent = value;
    events.onSilent?.(value);
  };
  const onData = () => {
    lastDataMs = performance.now();
    restarted = false;
    setSilent(false);
  };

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

  const open = async (attempt: number): Promise<void> => {
    if (!device.gatt) throw new Error(t("This sensor does not accept connections."));
    const isCurrent = () => wanted && attempt === current;
    const server = await device.gatt.connect();
    if (!wanted) device.gatt.disconnect();
    if (!isCurrent()) return;
    const live = onlyWhile(isCurrent, onData, events);
    if (kind === "hr") await subscribeHeartRate(server, live);
    else await subscribePower(server, live);
    if (!wanted) device.gatt.disconnect();
    // Dropped while subscribing: the event came too early to start a reconnection.
    else if (isCurrent()) assertLinked(server);
  };

  const subscribe = async (): Promise<boolean> => {
    const attempt = ++current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(t("The sensor did not answer. Wake it up, check that no other app is using it, then try again."))),
        CONNECT_TIMEOUT_MS,
      );
    });
    try {
      await Promise.race([open(attempt), timeout]);
    } catch (e) {
      // Silences this attempt, and leaves no half-open link behind for the next one.
      current++;
      device.gatt?.disconnect();
      throw e;
    } finally {
      clearTimeout(timer);
    }
    if (!wanted) return false;
    lastDataMs = performance.now();
    setSilent(false);
    events.onState("connected");
    return true;
  };

  const reconnect = async (why: "disconnected" | "silent") => {
    if (!wanted || reconnecting) return;
    reconnecting = true;
    try {
      events.onLink?.({ kind: why });
      events.onLog(why === "silent" ? t("{name}: connected but silent, connecting again", { name }) : t("{name}: connection lost", { name }));
      setSilent(false);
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

  const onDisconnected = () => void reconnect("disconnected");

  const checkSilence = () => {
    if (reconnecting) return;
    const forMs = performance.now() - lastDataMs;
    if (forMs >= SILENT_AFTER_MS) setSilent(true);
    if (forMs < RESTART_AFTER_MS || restarted) return;
    restarted = true;
    void reconnect("silent");
    device.gatt?.disconnect();
  };

  await subscribe();
  silenceTimer = setInterval(checkSilence, SILENCE_CHECK_MS);
  device.addEventListener("gattserverdisconnected", onDisconnected);
  events.onLink?.({ kind: "connected", deviceId: device.id, deviceName: name });
  events.onLog(t("{name}: connected", { name }));
  return {
    name,
    disconnect: () => {
      wanted = false;
      clearInterval(silenceTimer);
      cancelWait?.();
      device.removeEventListener("gattserverdisconnected", onDisconnected);
      device.gatt?.disconnect();
    },
  };
}

/** Passes on what a sensor sends while its attempt is the current one, and reports each notification to `onData`. */
function onlyWhile(isCurrent: () => boolean, onData: () => void, events: SensorEvents): SubscriptionEvents {
  return {
    isCurrent,
    onData: () => {
      if (!isCurrent()) return false;
      onData();
      return true;
    },
    onValue: (metric, value) => events.onValue(metric, value),
    onLog: (message) => {
      if (isCurrent()) events.onLog(message);
    },
    onContact: (contact) => events.onContact?.(contact),
    onTrainerStatus: (status) => events.onTrainerStatus?.(status),
    onTrainerStatusLink: (link) => {
      if (isCurrent()) events.onTrainerStatusLink?.(link);
    },
  };
}

/** What the subscriptions below report. */
interface SubscriptionEvents extends Required<Pick<SensorEvents, "onValue" | "onLog" | "onContact" | "onTrainerStatus" | "onTrainerStatusLink">> {
  isCurrent(): boolean;
  /** A notification arrived. False: it belongs to an attempt that was replaced, and must be ignored. */
  onData(): boolean;
}

function assertLinked(server: BluetoothRemoteGATTServer): void {
  if (server.connected === false) throw new Error(t("The sensor dropped the connection."));
}

/** Why a notification cannot be read. The parsers say which part is missing, but only in English. */
const cutShort = () => t("message cut short");

async function subscribeHeartRate(server: BluetoothRemoteGATTServer, events: SubscriptionEvents) {
  const service = await server.getPrimaryService("heart_rate");
  const ch = await service.getCharacteristic("heart_rate_measurement");
  // The on-screen log says when contact turns poor, not on every notification.
  let contact: boolean | undefined;
  const frozen = new FrozenHeartRate();
  let wasFrozen = false;
  ch.addEventListener("characteristicvaluechanged", () => {
    if (!ch.value || !events.onData()) return;
    try {
      const m = parseHeartRate(ch.value);
      if (m.contact === false && contact !== false) events.onLog(t("Heart rate monitor: poor skin contact"));
      contact = m.contact;
      events.onContact(m.contact);
      // A frozen value is left out, so the reading goes stale instead of passing for a measurement.
      const isFrozen = frozen.update(m, performance.now());
      if (isFrozen && !wasFrozen) events.onLog(t("Heart rate monitor: same value repeated without skin contact, ignored"));
      wasFrozen = isFrozen;
      if (!isFrozen) events.onValue("hr", m.bpm);
    } catch {
      events.onLog(t("Unreadable heart rate data: {error}", { error: cutShort() }));
    }
  });
  await ch.startNotifications();
}

async function subscribePower(server: BluetoothRemoteGATTServer, events: SubscriptionEvents) {
  const sources = new PowerSources();
  let cyclingPower = false;
  const send = ({ power, cadence }: PowerReadings) => {
    if (power !== undefined) events.onValue("power", power);
    if (cadence !== undefined) events.onValue("cadence", cadence);
  };

  // 1. Cycling Power profile (power meters and most smart trainers).
  try {
    const service = await server.getPrimaryService("cycling_power");
    const ch = await service.getCharacteristic("cycling_power_measurement");
    ch.addEventListener("characteristicvaluechanged", () => {
      if (!ch.value || !events.onData()) return;
      try {
        send(sources.cyclingPower(parseCyclingPower(ch.value), performance.now()));
      } catch {
        events.onLog(t("Unreadable power data: {error}", { error: cutShort() }));
      }
    });
    await ch.startNotifications();
    cyclingPower = true;
    events.onLog(t("Cycling Power profile active"));
  } catch {
    assertLinked(server);
    events.onLog(t("No Cycling Power profile on this sensor"));
  }

  // 2. Fitness Machine profile (smart trainer): fills in cadence, or power if needed.
  try {
    const service = await server.getPrimaryService("fitness_machine");
    const ch = await service.getCharacteristic("indoor_bike_data");
    ch.addEventListener("characteristicvaluechanged", () => {
      if (!ch.value || !events.onData()) return;
      try {
        send(sources.indoorBike(parseIndoorBikeData(ch.value), performance.now()));
      } catch {
        events.onLog(t("Unreadable trainer data: {error}", { error: cutShort() }));
      }
    });
    await ch.startNotifications();
    events.onLog(t("Fitness Machine profile active"));
  } catch {
    assertLinked(server);
    if (!cyclingPower) throw new Error(t("This sensor sends neither Cycling Power nor Fitness Machine data."));
  }

  // 3. Fitness Machine Status: the grade the game sends the trainer, if the trainer shares it with a second
  // app. Untested on real hardware (docs/FIELD-TESTS.md): its absence changes nothing else.
  try {
    const service = await server.getPrimaryService("fitness_machine");
    const ch = await service.getCharacteristic(FITNESS_MACHINE_STATUS_UUID);
    ch.addEventListener("characteristicvaluechanged", () => {
      // Not counted as data: a trainer can share its status without sending any power.
      if (!ch.value || !events.isCurrent()) return;
      try {
        events.onTrainerStatus(parseFitnessMachineStatus(ch.value));
      } catch {
        events.onLog(t("Unreadable trainer status: {error}", { error: cutShort() }));
      }
    });
    await ch.startNotifications();
    events.onTrainerStatusLink("subscribed");
    events.onLog(t("Trainer status notifications active"));
  } catch {
    events.onTrainerStatusLink("unavailable");
  }
}
