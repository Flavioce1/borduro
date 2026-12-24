import { afterEach, describe, expect, it, vi } from "vitest";
import { connectSensor, type SensorEvents } from "../app/renderer/src/ble/sensors";
import { PowerSources } from "../src/sensors/powerSources";
import { forSeeds, type Random } from "./fixtures/random";

/** A strap in a house full of radio noise: connections that fail or never answer, links that drop, silences. */
class Strap extends EventTarget {
  readonly id = "strap";
  readonly name = "Strap";
  healthy = false;
  linked = false;
  /** Notifications were turned on for this link. */
  notifying = false;
  silent = false;
  private characteristic: (EventTarget & { value?: DataView }) | undefined;

  constructor(private readonly random: Random) {
    super();
  }

  readonly gatt = {
    connect: async () => {
      await this.answer(0.3);
      this.linked = true;
      const strap = this;
      return {
        get connected() {
          return strap.linked;
        },
        getPrimaryService: async () => {
          await this.answer(0.1);
          return { getCharacteristic: async () => this.newCharacteristic() };
        },
      };
    },
    disconnect: () => this.drop(),
  };

  private async newCharacteristic() {
    await this.answer(0.1);
    const characteristic = Object.assign(new EventTarget(), {
      startNotifications: async () => {
        await this.answer(0.1);
        this.characteristic = characteristic;
        this.notifying = true;
      },
    });
    return characteristic;
  }

  /** Takes its time, fails, or never answers. */
  private async answer(trouble: number): Promise<void> {
    if (!this.healthy && this.random.chance(trouble)) {
      if (this.random.chance(0.4)) await new Promise<never>(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, this.random.int(0, 3000)));
      throw new Error("GATT operation failed");
    }
    await new Promise((resolve) => setTimeout(resolve, this.random.int(0, this.healthy ? 300 : 2000)));
  }

  drop(): void {
    if (!this.linked) return;
    this.linked = false;
    this.notifying = false;
    this.dispatchEvent(new Event("gattserverdisconnected"));
  }

  /** Sends a heart rate; false when nothing can hear it. */
  beat(bpm: number): boolean {
    if (!this.linked || !this.notifying || this.silent || !this.characteristic) return false;
    this.characteristic.value = new DataView(new Uint8Array([0x16, bpm]).buffer);
    this.characteristic.dispatchEvent(new Event("characteristicvaluechanged"));
    return true;
  }
}

describe("a Bluetooth sensor", () => {
  const { navigator } = globalThis;
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(globalThis, "navigator", { value: navigator, configurable: true });
  });

  it("always comes back by itself, gives each value once, and stops for good when the rider says so", async () => {
    await forSeeds(80, async (random) => {
      vi.useFakeTimers();
      const strap = new Strap(random);
      Object.defineProperty(globalThis, "navigator", { value: { bluetooth: { requestDevice: async () => strap } }, configurable: true });
      const heard: number[] = [];
      let state = "";
      let calls = 0;
      const events: SensorEvents = {
        onValue: (_, value) => void heard.push(value),
        onLog: () => void calls++,
        onState: (next) => {
          expect(next).not.toBe(state);
          state = next;
        },
        onLink: () => void calls++,
        onSilent: () => void calls++,
      };
      strap.healthy = true;
      const connecting = connectSensor("hr", events);
      await vi.advanceTimersByTimeAsync(2000);
      const handle = await connecting;
      strap.healthy = false;

      const second = async (bpm: number) => {
        const before = heard.length;
        // What it sends while the link is still being made may count or not.
        const sent = state === "connected" && strap.beat(bpm);
        expect(heard.slice(before)).toEqual(sent ? [bpm] : []);
        await vi.advanceTimersByTimeAsync(1000);
        return sent;
      };
      for (let s = random.int(20, 200); s > 0; s--) {
        if (random.chance(0.05)) strap.drop();
        if (random.chance(0.03)) strap.silent = !strap.silent;
        await second(random.int(60, 200));
      }

      if (random.chance(0.7)) {
        // The radio is good again: an attempt under way may take 30 s to be given up, and the next one is 10 s later.
        strap.healthy = true;
        strap.silent = false;
        for (let s = 0; s < 45; s++) await second(150);
        expect(state).toBe("connected");
        expect(await second(151)).toBe(true);
      }

      handle.disconnect();
      const [values, before] = [heard.length, calls];
      strap.healthy = true;
      for (let s = 0; s < 60; s++) {
        strap.beat(120);
        await vi.advanceTimersByTimeAsync(1000);
      }
      expect([heard.length, calls, strap.linked, vi.getTimerCount()]).toEqual([values, before, false, 0]);
    });
  });
});

describe("a trainer that speaks two profiles", () => {
  it("gives one power at a time, the one that is not silent, and never a value nobody sent", async () => {
    await forSeeds(400, (random) => {
      const sources = new PowerSources();
      const hasCrank = random.chance(0.6);
      const machineSends = { power: random.chance(0.7), cadence: random.chance(0.7) };
      let revolutions = 0;
      let lastCyclingMs = -Infinity;
      let cyclingOn = random.chance(0.8);
      for (let ms = 0; ms < 120_000; ms += random.int(100, 1000)) {
        if (random.chance(0.03)) cyclingOn = !cyclingOn;
        const [cycling, machine] = [random.int(0, 400), random.int(500, 900)];
        if (cyclingOn && random.chance(0.6)) {
          revolutions++;
          const out = sources.cyclingPower({ power: cycling, ...(hasCrank && { crank: { revolutions, eventTime1024: Math.round(revolutions * 700) % 65_536 } }) }, ms);
          lastCyclingMs = ms;
          expect(out.power).toBe(cycling);
          if (!hasCrank) expect(out.cadence).toBeUndefined();
          else if (out.cadence !== undefined && out.cadence !== 0) expect(out.cadence).toBeCloseTo(61_440 / 700, 3);
        } else {
          const out = sources.indoorBike({ ...(machineSends.power && { power: machine }), ...(machineSends.cadence && { cadence: 77 }) }, ms);
          expect(out.power).toBe(machineSends.power && ms - lastCyclingMs > 3000 ? machine : undefined);
          expect([undefined, 77]).toContain(out.cadence);
        }
      }
    });
  });
});
