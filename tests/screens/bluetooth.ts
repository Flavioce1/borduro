import type { SensorEvents, SensorHandle, SensorKind } from "../../app/renderer/src/ble/sensors";

/** The sensors connected in the test: send a reading with `sensors.power?.onValue("power", 200)`. */
export const sensors: Partial<Record<SensorKind, SensorEvents>> = {};
/** Makes the next connections fail, as when the sensor sleeps or Bluetooth is off. */
export const bluetooth: { failure: Error | undefined } = { failure: undefined };

export const fakeBluetooth = {
  connectSensor: async (kind: SensorKind, events: SensorEvents): Promise<SensorHandle> => {
    if (bluetooth.failure) throw bluetooth.failure;
    sensors[kind] = events;
    return { name: kind === "power" ? "KICKR" : "Strap", disconnect: () => delete sensors[kind] };
  },
};
