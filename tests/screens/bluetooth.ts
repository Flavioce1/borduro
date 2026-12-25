import type { SensorEvents, SensorHandle, SensorKind } from "../../app/renderer/src/ble/sensors";

/** The sensors connected in the test: send a reading with `sensors.power?.onValue("power", 200)`. */
export const sensors: Partial<Record<SensorKind, SensorEvents>> = {};
/** Makes the next connections fail, as when the sensor sleeps or Bluetooth is off; `asleep`: the search lasts until its list is closed. */
export const bluetooth: { failure: Error | undefined; asleep: boolean; closeList?: () => void } = { failure: undefined, asleep: false };

export const SENSOR_NAMES: Record<SensorKind, string> = { power: "KICKR", hr: "Strap" };

export const fakeBluetooth = {
  connectSensor: async (kind: SensorKind, events: SensorEvents): Promise<SensorHandle> => {
    if (bluetooth.failure) throw bluetooth.failure;
    if (bluetooth.asleep) {
      return new Promise((_resolve, reject) => {
        bluetooth.closeList = () => reject(new DOMException("User cancelled the requestDevice() chooser.", "NotFoundError"));
      });
    }
    window.coach.expectBle(kind);
    sensors[kind] = events;
    return { name: SENSOR_NAMES[kind], disconnect: () => delete sensors[kind] };
  },
};
