import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SensorEvents } from "../app/renderer/src/ble/sensors";
import { connect, disconnect, links, liveReadings, onLinksChange, onPower } from "../app/renderer/src/race/liveSensors";

const connectSensor = vi.hoisted(() => vi.fn());
vi.mock("../app/renderer/src/ble/sensors", () => ({ connectSensor }));

/** The state of each sensor as the start screen shows it, and what the rider reads when a connection fails. */
describe("sensor links", () => {
  const expectBle = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { coach: { expectBle, logSensorEvent: vi.fn() }, addEventListener: vi.fn() });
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

  it.each([
    ["nothing when they closed the list", new DOMException("User cancelled the requestDevice() chooser.", "NotFoundError"), undefined],
    ["that Bluetooth is off", new DOMException("Bluetooth adapter not available.", "NotFoundError"), "Bluetooth is off"],
    ["what to try when the sensor is silent", new DOMException("GATT operation failed.", "NetworkError"), "Wake it up"],
    ["the app's own message as it is", new Error("This sensor does not accept connections."), "does not accept connections"],
  ])("tells the rider %s", async (_name, error, problem) => {
    connectSensor.mockRejectedValueOnce(error);
    await connect("hr");
    expect(links.hr.state).toBe("idle");
    if (problem) expect(links.hr.problem).toContain(problem);
    else expect(links.hr.problem).toBeUndefined();
  });
});
