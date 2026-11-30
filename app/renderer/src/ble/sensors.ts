import { CadenceFromCrank, parseCyclingPower } from "../../../../src/sensors/cyclingPower";
import { parseHeartRate } from "../../../../src/sensors/heartRate";
import { parseIndoorBikeData } from "../../../../src/sensors/indoorBike";
import type { Metric } from "../../../../src/sensors/liveReadings";

/**
 * Connexion aux capteurs par Web Bluetooth (standard du navigateur, inclus dans Electron).
 * Rien que des profils ouverts : Cycling Power, Fitness Machine (home-trainer), Heart Rate.
 * On ne fait que lire : aucune commande n'est envoyee, pour ne pas gener le jeu.
 */

export type SensorKind = "power" | "hr";

export interface SensorEvents {
  onValue(metric: Metric, value: number): void;
  onLog(message: string): void;
  onState(state: "connected" | "reconnecting" | "lost"): void;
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

export async function connectSensor(kind: SensorKind, events: SensorEvents): Promise<SensorHandle> {
  const device = await navigator.bluetooth.requestDevice({
    filters: FILTERS[kind],
    optionalServices: ["cycling_power", "fitness_machine", "heart_rate"],
  });
  const name = device.name ?? "Capteur sans nom";
  let wanted = true;

  const subscribe = async () => {
    if (!device.gatt) throw new Error("Ce capteur n'accepte pas de connexion.");
    const server = await device.gatt.connect();
    if (kind === "hr") await subscribeHeartRate(server, events);
    else await subscribePower(server, events);
    events.onState("connected");
  };

  device.addEventListener("gattserverdisconnected", async () => {
    if (!wanted) return;
    events.onLog(`${name} : connexion perdue`);
    events.onState("reconnecting");
    for (let i = 1; i <= RECONNECT_TRIES && wanted; i++) {
      await new Promise((r) => setTimeout(r, 1000 * i));
      try {
        await subscribe();
        events.onLog(`${name} : reconnecte (essai ${i})`);
        return;
      } catch {
        events.onLog(`${name} : essai de reconnexion ${i} echoue`);
      }
    }
    events.onState("lost");
  });

  await subscribe();
  events.onLog(`${name} : connecte`);
  return {
    name,
    disconnect: () => {
      wanted = false;
      device.gatt?.disconnect();
    },
  };
}

async function subscribeHeartRate(server: BluetoothRemoteGATTServer, events: SensorEvents) {
  const service = await server.getPrimaryService("heart_rate");
  const ch = await service.getCharacteristic("heart_rate_measurement");
  ch.addEventListener("characteristicvaluechanged", () => {
    if (!ch.value) return;
    try {
      const m = parseHeartRate(ch.value);
      if (m.contact === false) events.onLog("Ceinture cardio : mauvais contact avec la peau");
      events.onValue("hr", m.bpm);
    } catch (e) {
      events.onLog(`Trame cardio illisible : ${String(e)}`);
    }
  });
  await ch.startNotifications();
}

async function subscribePower(server: BluetoothRemoteGATTServer, events: SensorEvents) {
  const cadence = new CadenceFromCrank();
  let powerFromCps = false;
  let cadenceFromCps = false;

  // 1. Profil Cycling Power (capteur de puissance, et la plupart des home-trainers).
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
        events.onLog(`Trame puissance illisible : ${String(e)}`);
      }
    });
    await ch.startNotifications();
    powerFromCps = true;
    events.onLog("Profil Cycling Power actif");
  } catch {
    events.onLog("Pas de profil Cycling Power sur ce capteur");
  }

  // 2. Profil Fitness Machine (home-trainer) : complete la cadence, ou la puissance si besoin.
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
        events.onLog(`Trame home-trainer illisible : ${String(e)}`);
      }
    });
    await ch.startNotifications();
    events.onLog("Profil Fitness Machine actif");
  } catch {
    if (!powerFromCps) throw new Error("Ce capteur n'envoie ni Cycling Power ni Fitness Machine.");
  }
}
