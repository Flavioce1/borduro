import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SensorEvents } from "../app/renderer/src/ble/sensors";
import { connect, disconnect, endSearch, links, liveReadings, onLinksChange, onPower, sensorLog, sensorsFound } from "../app/renderer/src/race/liveSensors";
import type { BleDeviceChoice } from "../app/shared/api";

const connectSensor = vi.hoisted(() => vi.fn());
vi.mock("../app/renderer/src/ble/sensors", () => ({ connectSensor }));

/** The state of each sensor as the start screen shows it, and what the rider reads when a connection fails. */
describe("sensor links", () => {
  const expectBle = vi.fn();
  const chooseBleDevice = vi.fn();
  let list: ((devices: BleDeviceChoice[]) => void) | undefined;
  const onBleDevices = (callback: typeof list) => {
    list = callback;
    return () => (list = undefined);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { coach: { expectBle, onBleDevices, chooseBleDevice, logSensorEvent: vi.fn() }, addEventListener: vi.fn() });
  });
  afterEach(() => {
    disconnect("power");
    disconnect("hr");
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("goes from searching to connected, then passes readings on", async () => {
    let events: SensorEvents | undefined;
    const handle = { name: "KICKR", disconnect: vi.fn() };
    connectSensor.mockImplementation(async (_kind, e: SensorEvents) => {
      events = e;
      return handle;
    });
    const states: string[] = [];
    const stop = onLinksChange(() => states.push(links.power.state));
    const powers: number[] = [];
    const stopPower = onPower((power) => powers.push(power));

    await connect("power");
    expect(expectBle).toHaveBeenCalledWith("power");
    expect(states).toEqual(["searching", "connected"]);

    events!.onValue("power", 240);
    events!.onValue("cadence", 90);
    expect(powers).toEqual([240]);
    expect(liveReadings.snapshot(Date.now()).power).toMatchObject({ status: "ok", value: 240 });

    // A drop keeps the handle, so that the rider can still disconnect.
    events!.onState("reconnecting");
    expect(links.power).toMatchObject({ state: "reconnecting", handle });
    disconnect("power");
    expect(handle.disconnect).toHaveBeenCalledOnce();
    expect(links.power).toEqual({ state: "idle" });
    stop();
    stopPower();
  });

  it("searches for one sensor at a time", async () => {
    let found!: (handle: unknown) => void;
    connectSensor.mockReturnValueOnce(new Promise((resolve) => (found = resolve)));
    const first = connect("power");
    await connect("hr");
    expect(connectSensor).toHaveBeenCalledOnce();
    expect(links.hr.state).toBe("idle");
    found({ name: "KICKR", disconnect: vi.fn() });
    await first;
  });

  /** A search that lasts until something closes it, as in the browser. */
  const cancelled = () => new DOMException("User cancelled the requestDevice() chooser.", "NotFoundError");
  function search(kind: "power" | "hr") {
    connectSensor.mockImplementationOnce(() => new Promise((_resolve, reject) => chooseBleDevice.mockImplementationOnce(() => reject(cancelled()))));
    const done = connect(kind);
    list!([]);
    return done;
  }

  it("says nothing when the rider closed the list", async () => {
    const done = search("power");
    expect(sensorsFound).toEqual([]);
    endSearch();
    await done;
    expect(chooseBleDevice).toHaveBeenCalledWith("");
    expect(links.power).toEqual({ state: "idle" });
    expect(sensorsFound).toBeUndefined();
    expect(list).toBeUndefined();
  });

  it("ends a search that found nothing in a minute, and says what to try", async () => {
    const done = search("hr");
    await vi.advanceTimersByTimeAsync(59_000);
    expect(links.hr.state).toBe("searching");
    await vi.advanceTimersByTimeAsync(1000);
    await done;
    expect(links.hr.state).toBe("idle");
    expect(links.hr.problem).toContain("No sensor found");
  });

  it("leaves the list open when it holds a sensor", async () => {
    const done = search("power");
    list!([{ id: "1", name: "KICKR" }]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(chooseBleDevice).not.toHaveBeenCalled();
    expect(sensorsFound).toEqual([{ id: "1", name: "KICKR" }]);
    endSearch();
    await done;
  });

  it.each([
    // Electron's own answer when the computer's Bluetooth is switched off: no list ever opened.
    ["that Bluetooth is off", cancelled(), "Bluetooth is off"],
    ["that Bluetooth is missing", new DOMException("Bluetooth adapter not available.", "NotFoundError"), "Bluetooth is off or missing"],
    ["that Bluetooth is refused", new DOMException("User denied the browser permission to scan for Bluetooth devices.", "NotFoundError"), "not allowed to use Bluetooth"],
    ["what to try when the sensor is silent", new DOMException("GATT operation failed.", "NetworkError"), "Wake it up"],
    ["the same when the browser itself fails", new TypeError("Cannot read properties of undefined"), "Wake it up"],
    ["the app's own message as it is", new Error("This sensor does not accept connections."), "does not accept connections"],
  ])("tells the rider %s", async (_name, error, problem) => {
    connectSensor.mockRejectedValueOnce(error);
    await connect("hr");
    expect(links.hr.state).toBe("idle");
    expect(links.hr.problem).toContain(problem);
    // The log on the screen says the same, never the browser's words.
    expect(sensorLog[0]).toBe(`Could not connect: ${links.hr.problem}`);
  });
});
