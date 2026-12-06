import { SensorsOnlyAdapter, type SensorsOnlyOptions } from "../../../../src/game/sensorsOnly";
import { onPower, onTrainerStatus } from "./liveSensors";

/**
 * A sensors-only ride fed by the shared Bluetooth sensors: estimated speed and distance from the power
 * meter, on the grade the trainer reports when it does. Shown in the diagnostics; the coach does not use
 * it yet. Call `stop` to unsubscribe.
 */
export function watchSensorsOnlyRide(options: SensorsOnlyOptions): { adapter: SensorsOnlyAdapter; stop: () => void } {
  const adapter = new SensorsOnlyAdapter(options);
  // Power listeners get a monotonic clock; the adapter, like the trainer status, works in wall-clock time.
  const stops = [
    onPower((watts) => adapter.onPower(watts, Date.now())),
    onTrainerStatus((status, atMs) => adapter.onTrainerStatus(status, atMs)),
  ];
  return { adapter, stop: () => stops.forEach((stop) => stop()) };
}
