import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectSensor, type SensorEvents } from "../app/renderer/src/ble/sensors";
import type { LinkEvent } from "../src/sensors/sensorLog";

type Listener = () => void;

class FakeEmitter {
  private readonly listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

function makeFakeHrDevice(connectImpl: () => Promise<void>) {
  const device = new FakeEmitter();
  const hrChar = new FakeEmitter() as FakeEmitter & {
    value: DataView | undefined;
    startNotifications: () => Promise<unknown>;
  };
  hrChar.value = new DataView(new Uint8Array([0x00, 150]).buffer);
  const startNotifications = vi.fn(async () => hrChar);
  hrChar.startNotifications = startNotifications;

  const service = {
    getCharacteristic: vi.fn(async () => hrChar),
  };
  const server = {
    getPrimaryService: vi.fn(async () => service),
  };
  const gatt = {
    connect: vi.fn(async () => {
      await connectImpl();
      return server;
    }),
    disconnect: vi.fn(),
  };

  Object.assign(device, {
    id: "hr-1",
    name: "HR Strap",
    gatt,
  });

  return {
    device,
    gatt,
    hrChar,
    startNotifications,
  };
}

function makeEvents() {
  const states: Array<"connected" | "reconnecting" | "lost"> = [];
  const links: LinkEvent[] = [];
  const values: Array<[string, number]> = [];
  const logs: string[] = [];
  const events: SensorEvents = {
    onValue: (metric, value) => values.push([metric, value]),
    onLog: (m) => logs.push(m),
    onState: (s) => states.push(s),
    onLink: (e) => links.push(e),
  };
  return { events, states, links, values, logs };
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("connectSensor reconnect reliability", () => {
  const originalNavigator = globalThis.navigator;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(globalThis, "navigator", { value: originalNavigator, configurable: true });
  });

  function stubBluetooth(device: unknown) {
    Object.defineProperty(globalThis, "navigator", {
      value: { bluetooth: { requestDevice: vi.fn(async () => device) } },
      configurable: true,
    });
  }

  it("emits lost once after 5 quick attempts, keeps retrying slowly, and reconnects later", async () => {
    let remainingFailures = 0;
    const fake = makeFakeHrDevice(async () => {
      if (remainingFailures > 0) {
        remainingFailures--;
        throw new Error("device unreachable");
      }
    });
    stubBluetooth(fake.device);
    const { events, states, links } = makeEvents();

    const handle = await connectSensor("hr", events);
    expect(states).toEqual(["connected"]);
    states.length = 0;
    links.length = 0;

    // 5 quick failures + 1 slow failure, then attempt 7 succeeds.
    remainingFailures = 6;
    fake.device.emit("gattserverdisconnected");
    expect(states).toEqual(["reconnecting"]);

    // Quick attempts take 1 + 2 + 3 + 4 + 5 = 15 s.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(links.filter((e) => e.kind === "gave-up")).toEqual([{ kind: "gave-up", attempts: 5 }]);
    expect(states).toEqual(["reconnecting", "lost"]);

    // Attempt 6 fails at +10 s: no duplicate gave-up / lost.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(links.filter((e) => e.kind === "reconnect-failed")).toHaveLength(6);
    expect(links.filter((e) => e.kind === "gave-up")).toHaveLength(1);
    expect(states).toEqual(["reconnecting", "lost"]);

    // Attempt 7 succeeds at +10 s.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(links.filter((e) => e.kind === "reconnected")).toEqual([{ kind: "reconnected", attempt: 7 }]);
    expect(links.filter((e) => e.kind === "gave-up")).toHaveLength(1);
    expect(states).toEqual(["reconnecting", "lost", "connected"]);

    // Subsequent disconnect stops retrying once disconnected by the caller.
    remainingFailures = 100;
    fake.device.emit("gattserverdisconnected");
    await vi.advanceTimersByTimeAsync(15_000);
    const attemptsBeforeDisconnect = fake.gatt.connect.mock.calls.length;
    handle.disconnect();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fake.gatt.connect.mock.calls.length).toBe(attemptsBeforeDisconnect);
  });

  it("runs only one reconnect loop at a time per device", async () => {
    const attempt1 = deferred();
    let call = 0;
    const fake = makeFakeHrDevice(async () => {
      call++;
      if (call === 2) await attempt1.promise;
    });
    stubBluetooth(fake.device);
    const { events, states, links, values } = makeEvents();

    await connectSensor("hr", events);
    states.length = 0;
    links.length = 0;
    values.length = 0;

    // First drop starts loop 1 (attempt 1 pending at t = 1 s).
    fake.device.emit("gattserverdisconnected");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fake.gatt.connect).toHaveBeenCalledTimes(2);

    // A second drop while loop 1 is in flight must not start a second loop.
    fake.device.emit("gattserverdisconnected");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fake.gatt.connect).toHaveBeenCalledTimes(2);
    expect(links.filter((e) => e.kind === "disconnected")).toHaveLength(1);
    expect(links.filter((e) => e.kind === "reconnect-attempt")).toEqual([{ kind: "reconnect-attempt", attempt: 1 }]);

    attempt1.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(links.filter((e) => e.kind === "reconnected")).toEqual([{ kind: "reconnected", attempt: 1 }]);
    expect(states).toEqual(["reconnecting", "connected"]);
  });

  it("does not reconnect after the first connection fails", async () => {
    let first = true;
    const fake = makeFakeHrDevice(async () => {
      if (first) {
        first = false;
        fake.device.emit("gattserverdisconnected");
        throw new Error("initial failure");
      }
    });
    stubBluetooth(fake.device);
    const { events, states, links } = makeEvents();

    await expect(connectSensor("hr", events)).rejects.toThrow("initial failure");
    // Even if another disconnect arrives later, the failed sensor must stay idle.
    fake.device.emit("gattserverdisconnected");
    await vi.advanceTimersByTimeAsync(30_000);

    expect(fake.gatt.connect).toHaveBeenCalledTimes(1);
    expect(states).toEqual([]);
    expect(links).toEqual([]);
  });
});
