import { describe, expect, it } from "vitest";
import { createRacePowerBlocker, type PowerSaveBlockerApi } from "../app/main/powerSave";

function fakePowerSaveBlocker() {
  let nextId = 0;
  const active = new Map<number, string>();
  const starts: string[] = [];
  const stops: number[] = [];
  const api: PowerSaveBlockerApi = {
    start(type) {
      const id = nextId++;
      starts.push(type);
      active.set(id, type);
      return id;
    },
    stop(id) {
      stops.push(id);
      active.delete(id);
    },
    isStarted(id) {
      return active.has(id);
    },
  };
  return { api, active, starts, stops };
}

describe("race power save blocker", () => {
  it("prevents app suspension while racing and releases id 0 on stop", () => {
    const fake = fakePowerSaveBlocker();
    const blocker = createRacePowerBlocker(fake.api);

    expect(fake.active.size).toBe(0);
    blocker.start();
    expect(fake.starts).toEqual(["prevent-app-suspension"]);
    expect(fake.active.size).toBe(1);

    blocker.stop();
    expect(fake.stops).toEqual([0]);
    expect(fake.active.size).toBe(0);
  });

  it("never creates a second blocker when started twice", () => {
    const fake = fakePowerSaveBlocker();
    const blocker = createRacePowerBlocker(fake.api);

    blocker.start();
    blocker.start();
    expect(fake.starts).toEqual(["prevent-app-suspension"]);
    expect(fake.active.size).toBe(1);

    blocker.stop();
    expect(fake.stops).toEqual([0]);
    expect(fake.active.size).toBe(0);
  });

  it("ignores stop when inactive or already stopped", () => {
    const fake = fakePowerSaveBlocker();
    const blocker = createRacePowerBlocker(fake.api);

    blocker.stop();
    expect(fake.stops).toEqual([]);

    blocker.start();
    blocker.stop();
    blocker.stop();
    expect(fake.stops).toEqual([0]);
  });

  it("starts a fresh blocker when entering race mode again", () => {
    const fake = fakePowerSaveBlocker();
    const blocker = createRacePowerBlocker(fake.api);

    blocker.start();
    blocker.stop();
    blocker.start();
    expect(fake.starts).toEqual(["prevent-app-suspension", "prevent-app-suspension"]);
    expect(fake.active.size).toBe(1);
    expect([...fake.active.keys()]).toEqual([1]);

    blocker.stop();
    expect(fake.stops).toEqual([0, 1]);
    expect(fake.active.size).toBe(0);
  });

  it("recovers if the underlying blocker was stopped externally", () => {
    const fake = fakePowerSaveBlocker();
    const blocker = createRacePowerBlocker(fake.api);

    blocker.start();
    fake.active.delete(0);
    expect(fake.active.size).toBe(0);

    blocker.start();
    expect(fake.starts).toEqual(["prevent-app-suspension", "prevent-app-suspension"]);
    expect([...fake.active.keys()]).toEqual([1]);

    fake.active.delete(1);
    blocker.stop();
    expect(fake.stops).toEqual([]);
  });
});
