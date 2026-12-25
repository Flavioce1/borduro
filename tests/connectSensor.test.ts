import { afterEach, describe, expect, it, vi } from "vitest";
import { connectSensor, type SensorEvents, type SensorKind } from "../app/renderer/src/ble/sensors";
import { FITNESS_MACHINE_STATUS_UUID } from "../src/sensors/fitnessMachineStatus";

/** Every sensor and trainer announces its own mix of Bluetooth profiles: these tests connect to each mix. */

const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];

class Characteristic extends EventTarget {
  value: DataView | undefined;
  startNotifications = async () => this;
  /** A notification sent by the sensor. */
  send(...bytes: number[]): void {
    this.value = new DataView(new Uint8Array(bytes).buffer);
    this.dispatchEvent(new Event("characteristicvaluechanged"));
  }
}

/** A device with the given characteristics, by service. */
async function connectTo<C extends Record<string, Characteristic>>(kind: SensorKind, services: Record<string, C>) {
  const find = <T>(from: Record<string, T>, name: string): T => {
    const found = from[name];
    if (!found) throw new DOMException(`No ${name}`, "NotFoundError");
    return found;
  };
  const server = {
    getPrimaryService: async (service: string) => {
      const characteristics = find(services, service);
      return { getCharacteristic: async (name: string) => find(characteristics, name) };
    },
  };
  const gatt = { connect: async () => server, disconnect: vi.fn() };
  const device = Object.assign(new EventTarget(), { id: "device-1", name: "KICKR", gatt });
  vi.stubGlobal("navigator", { bluetooth: { requestDevice: async () => device } });

  const values: [string, number][] = [];
  const log: string[] = [];
  const events = {
    onValue: (metric, value) => values.push([metric, value]),
    onLog: (message) => log.push(message),
    onState: vi.fn(),
    onContact: vi.fn(),
    onTrainerStatus: vi.fn(),
    onTrainerStatusLink: vi.fn(),
  } satisfies SensorEvents;
  const handle = await connectSensor(kind, events);
  return { handle, gatt, values, log, events };
}

/** Indoor Bike Data without speed: cadence, then power. */
const bikeData = (cadence: number, power: number) => [...u16(1 | (1 << 2) | (1 << 6)), ...u16(cadence * 2), ...u16(power)];
/** Cycling Power with crank data: revolutions, then the time of the last one in 1/1024 s. */
const crankData = (power: number, revolutions: number, time1024: number) => [...u16(1 << 5), ...u16(power), ...u16(revolutions), ...u16(time1024)];

afterEach(() => vi.unstubAllGlobals());

describe("connecting a power sensor", () => {
  it("reads power and cadence from a power meter", async () => {
    const measurement = new Characteristic();
    const { values, events } = await connectTo("power", { cycling_power: { cycling_power_measurement: measurement } });
    measurement.send(...crankData(250, 10, 0));
    measurement.send(...crankData(260, 13, 2048));
    expect(values).toEqual([["power", 250], ["power", 260], ["cadence", 90]]);
    expect(events.onTrainerStatusLink).toHaveBeenCalledWith("unavailable");
  });

  it("takes each value from one profile only when a trainer has both", async () => {
    const measurement = new Characteristic();
    const bike = new Characteristic();
    const { values } = await connectTo("power", {
      cycling_power: { cycling_power_measurement: measurement },
      fitness_machine: { indoor_bike_data: bike },
    });
    // No crank data in this trainer's power profile: its cadence comes from the other one.
    measurement.send(...u16(0), ...u16(250));
    bike.send(...bikeData(88, 999));
    expect(values).toEqual([["power", 250], ["cadence", 88]]);

    // Once its cranks give a cadence, the other profile is no longer needed.
    measurement.send(...crankData(255, 10, 0));
    measurement.send(...crankData(255, 13, 2048));
    values.length = 0;
    bike.send(...bikeData(20, 999));
    expect(values).toEqual([]);
  });

  it("reads a trainer that only has the Fitness Machine profile, and the grade it shares", async () => {
    const bike = new Characteristic();
    const status = new Characteristic();
    const { values, events } = await connectTo("power", {
      fitness_machine: { indoor_bike_data: bike, [FITNESS_MACHINE_STATUS_UUID]: status },
    });
    bike.send(...bikeData(92, 275));
    expect(values).toEqual([["power", 275], ["cadence", 92]]);

    expect(events.onTrainerStatusLink).toHaveBeenCalledWith("subscribed");
    // Simulation parameters: wind 0, grade 4.5 %, rolling resistance and drag.
    status.send(0x12, ...u16(0), ...u16(450), 40, 51);
    expect(events.onTrainerStatus).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "indoor-bike-simulation", simulation: expect.objectContaining({ gradePercent: 4.5 }) }),
    );
  });

  it("refuses a device with neither profile and lets it go", async () => {
    const disconnect = vi.fn();
    const server = { getPrimaryService: async () => Promise.reject(new DOMException("No service", "NotFoundError")) };
    const device = Object.assign(new EventTarget(), { id: "lamp", name: "Lamp", gatt: { connect: async () => server, disconnect } });
    vi.stubGlobal("navigator", { bluetooth: { requestDevice: async () => device } });
    const onState = vi.fn();
    await expect(connectSensor("power", { onValue: vi.fn(), onLog: vi.fn(), onState })).rejects.toThrow("neither Cycling Power nor Fitness Machine");
    expect(disconnect).toHaveBeenCalledOnce();
    expect(onState).not.toHaveBeenCalled();
  });

  it("reports an unreadable frame without inventing a value, and keeps reading", async () => {
    const measurement = new Characteristic();
    const { values, log } = await connectTo("power", { cycling_power: { cycling_power_measurement: measurement } });
    measurement.send(0);
    expect(values).toEqual([]);
    expect(log.at(-1)).toBe("Unreadable power data: message cut short");
    measurement.send(...u16(0), ...u16(210));
    expect(values).toEqual([["power", 210]]);
  });
});

describe("connecting a heart rate monitor", () => {
  it("says once that the skin contact is poor, until it is good again", async () => {
    const measurement = new Characteristic();
    const { values, log, events } = await connectTo("hr", { heart_rate: { heart_rate_measurement: measurement } });
    const poor = 0x04;
    const good = 0x04 | 0x02;
    for (const flags of [good, poor, poor, good, poor]) measurement.send(flags, 150);
    expect(values).toHaveLength(5);
    expect(log.filter((m) => m.includes("poor skin contact"))).toHaveLength(2);
    expect(events.onContact.mock.calls.flat()).toEqual([true, false, false, true, false]);
  });

  it("lets the device go when the rider disconnects", async () => {
    const { handle, gatt } = await connectTo("hr", { heart_rate: { heart_rate_measurement: new Characteristic() } });
    expect(handle.name).toBe("KICKR");
    handle.disconnect();
    expect(gatt.disconnect).toHaveBeenCalledOnce();
  });
});
