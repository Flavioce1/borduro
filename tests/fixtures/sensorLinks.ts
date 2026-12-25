import type { SensorEvents } from "../../app/renderer/src/ble/sensors";

/**
 * Stands in for ble/sensors in the live races, without Bluetooth:
 *   vi.mock("../app/renderer/src/ble/sensors", () => import("./fixtures/sensorLinks"));
 */

/** The callbacks of the sensors connected, for the race to send its readings through. */
export const sensorLinks: Partial<Record<"power" | "hr", SensorEvents>> = {};

export async function connectSensor(kind: "power" | "hr", events: SensorEvents) {
  sensorLinks[kind] = events;
  return { name: kind, disconnect: () => delete sensorLinks[kind] };
}
