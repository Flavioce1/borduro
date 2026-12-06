import { describe, expect, it } from "vitest";
import { ReplaySource } from "../src/adapters/replay";
import { fitCriticalPower } from "../src/engine/criticalPower";
import { WBalanceTracker } from "../src/engine/wBalance";
import type { Sample } from "../src/types";

function makeRace(): Sample[] {
  const samples: Sample[] = [];
  for (let t = 0; t < 300; t++) {
    // 120 s tranquilles, puis 100 s a 360 W, puis 80 s tranquilles
    const power = t < 120 ? 220 : t < 220 ? 360 : 200;
    samples.push({ t, power, hr: 150 + Math.floor(t / 10) });
  }
  return samples;
}

describe("ReplaySource", () => {
  it("emet toutes les mesures dans l'ordre", async () => {
    const race = makeRace();
    const received: Sample[] = [];
    await new ReplaySource(race, Number.POSITIVE_INFINITY).start((s) => received.push(s));
    expect(received).toHaveLength(race.length);
    expect(received[0]?.t).toBe(0);
    expect(received.at(-1)?.t).toBe(299);
  });

  it("s'arrete quand on appelle stop", async () => {
    const received: Sample[] = [];
    const source = new ReplaySource(makeRace(), Number.POSITIVE_INFINITY);
    await source.start((s) => {
      received.push(s);
      if (received.length === 10) source.stop();
    });
    expect(received).toHaveLength(10);
  });

  it("refuse une vitesse invalide", () => {
    expect(() => new ReplaySource([], 0)).toThrow();
  });

  it("supporte la pause, la reprise et le changement de vitesse", async () => {
    const samples: Sample[] = [
      { t: 0, power: 200 },
      { t: 0.02, power: 220 },
      { t: 0.04, power: 240 },
    ];
    const source = new ReplaySource(samples, 1);
    const received: Sample[] = [];
    const running = source.start((s) => {
      received.push(s);
      if (received.length === 1) source.pause();
    });
    await new Promise((r) => setTimeout(r, 40));
    expect(source.isPaused).toBe(true);
    expect(received).toHaveLength(1);
    source.setSpeed(10);
    source.resume();
    await running;
    expect(received).toHaveLength(3);
    expect(source.currentSpeed).toBe(10);
  });
});

describe("replay + W' balance (integration)", () => {
  it("la reserve baisse pendant l'effort a 360 W puis remonte", async () => {
    const model = fitCriticalPower({ best5min: 330, best20min: 280 });
    const tracker = new WBalanceTracker(model);
    const balances: number[] = [];
    await new ReplaySource(makeRace(), Number.POSITIVE_INFINITY).start((s) => {
      balances.push(tracker.update(s.power, 1));
    });
    const beforeEffort = balances[119] as number;
    const endOfEffort = balances[219] as number;
    const afterRecovery = balances[299] as number;
    expect(endOfEffort).toBeLessThan(beforeEffort);
    expect(afterRecovery).toBeGreaterThan(endOfEffort);
  });
});
