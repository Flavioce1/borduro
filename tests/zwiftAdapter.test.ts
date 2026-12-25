import { describe, expect, it } from "vitest";
import { bestQuality } from "../src/game/adapter";
import { ZWIFT_CAPABILITIES, ZwiftAdapter, type ZwiftFileMessage } from "../src/game/zwift";
import type { GameProgress } from "../src/race/gameProgress";
import { LiveDistance } from "../src/race/liveDistance";
import type { PositionPoint } from "../src/race/zwiftOdometer";

type Message = ZwiftFileMessage & { fileMtimeMs: number; error?: string };

/**
 * The logic that lived in app/main/index.ts (startWatcher) before the Zwift adapter, copied verbatim
 * except for the clock, which is passed in. The adapter must send exactly the same messages.
 */
function legacyWatcher(send: (m: Message) => void) {
  let live = new LiveDistance();
  let lastFit: Message | undefined;
  const withEstimate = (m: Message, now: number): Message | undefined => {
    const estimate = live.estimate(now);
    return estimate ? { ...m, progress: estimate } : undefined;
  };
  return {
    onFile(m: Message, now: number) {
      if (m.progress?.rideStartMs !== undefined && m.progress.rideStartMs !== lastFit?.progress?.rideStartMs) {
        live = new LiveDistance();
      }
      lastFit = m;
      if (m.progress) live.onFit(m.progress);
      send(withEstimate(m, now) ?? m);
    },
    tick(now: number) {
      const m = lastFit && withEstimate({ ...lastFit, writeIntervalS: undefined }, now);
      if (m) send(m);
    },
    onPositions(positions: PositionPoint[]) {
      for (const p of positions) live.onPosition(p);
    },
  };
}

function adapterWatcher(send: (m: Message) => void) {
  const zwift = new ZwiftAdapter<Message>();
  return {
    onFile: (m: Message, now: number) => {
      const update = zwift.onFile(m, now);
      if (update) send(update);
    },
    tick: (now: number) => {
      const m = zwift.tick(now);
      if (m) send(m);
    },
    onPositions: (positions: PositionPoint[]) => zwift.onPositions(positions),
  };
}

/** Deterministic pseudo-random numbers, so a failure can be replayed. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 2 ** 32;
    return s / 2 ** 32;
  };
}

const T0 = Date.UTC(2026, 11, 6, 10, 0, 0);

function fit(rideStartMs: number, atS: number, distanceM: number, speedKmh: number): GameProgress {
  return { distanceM, speedKmh, trendSpeedKmh: speedKmh, lastSampleMs: rideStartMs + atS * 1000, rideStartMs, lastPowerW: 220 };
}

/** Two rides with file writes, write errors, log positions (with gaps) and one-second ticks. */
function scriptedRide(seed: number) {
  const rnd = random(seed);
  const events: ({ kind: "file"; m: Message } | { kind: "positions"; points: PositionPoint[] } | { kind: "tick" })[] = [];
  const nows: number[] = [];
  for (const [ride, rideStartMs] of [T0, T0 + 3 * 3600_000].entries()) {
    let distance = 0;
    let x = 0;
    const positions: PositionPoint[] = [];
    for (let s = 0; s < 1800; s++) {
      const speedMs = 8 + 4 * rnd();
      distance += speedMs;
      x += speedMs * 100 * 0.97; // the straight chord between two positions cuts the bends
      const now = rideStartMs + s * 1000;
      const gap = s > 900 && s < 1300 && ride === 1; // the game stops logging positions for a while
      if (s % 8 === 0 && !gap) {
        positions.push({ atMs: now, x, y: 0, z: 0 });
        events.push({ kind: "positions", points: [...positions] });
        nows.push(now);
      }
      if (s > 0 && s % 38 === 0) {
        const error = rnd() < 0.1;
        events.push({
          kind: "file",
          m: {
            progress: error ? undefined : fit(rideStartMs, s, distance, speedMs * 3.6),
            fileMtimeMs: now,
            writeIntervalS: 38,
            ...(error && { error: "being written" }),
          },
        });
        nows.push(now + 300);
      }
      events.push({ kind: "tick" });
      nows.push(now + 500);
    }
  }
  return { events, nows };
}

describe("ZwiftAdapter", () => {
  it("sends exactly the messages the former main-process watcher sent", () => {
    for (const seed of [1, 2, 3]) {
      const { events, nows } = scriptedRide(seed);
      const before: Message[] = [];
      const after: Message[] = [];
      const a = legacyWatcher((m) => before.push(m));
      const b = adapterWatcher((m) => after.push(m));
      events.forEach((e, i) => {
        const now = nows[i] as number;
        for (const w of [a, b]) {
          if (e.kind === "file") w.onFile(e.m, now);
          else if (e.kind === "positions") w.onPositions(e.points);
          else w.tick(now);
        }
      });
      expect(after.length).toBeGreaterThan(3000);
      expect(after).toEqual(before);
    }
  });

  it("sends nothing on a tick before the first file read", () => {
    expect(new ZwiftAdapter().tick(T0)).toBeUndefined();
  });

  it("forwards a file read error as is when no ride is known yet", () => {
    const m = { progress: undefined, writeIntervalS: undefined, fileMtimeMs: T0, error: "busy" };
    expect(new ZwiftAdapter<Message>().onFile(m, T0)).toBe(m);
  });

  it("replaces the file's progress with the live estimate", () => {
    const zwift = new ZwiftAdapter<Message>();
    const sent = zwift.onFile({ progress: fit(T0, 60, 600, 36), writeIntervalS: 38, fileMtimeMs: T0 }, T0 + 70_000);
    // 10 s after the last record at 36 km/h: 100 m further.
    expect(sent?.progress?.distanceM).toBeCloseTo(700);
    expect(sent?.progress?.lastSampleMs).toBe(T0 + 70_000);
    expect(sent?.writeIntervalS).toBe(38);
    expect(zwift.tick(T0 + 71_000)?.writeIntervalS).toBeUndefined();
  });

  it("starts from scratch on a new ride", () => {
    const zwift = new ZwiftAdapter<Message>();
    zwift.onFile({ progress: fit(T0, 600, 6000, 36), writeIntervalS: 38, fileMtimeMs: T0 }, T0 + 600_000);
    const next = T0 + 3600_000;
    const sent = zwift.onFile({ progress: fit(next, 10, 50, 18), writeIntervalS: 38, fileMtimeMs: next }, next + 10_000);
    expect(sent?.progress?.distanceM).toBeCloseTo(50);
    expect(sent?.progress?.rideStartMs).toBe(next);
  });

  it("reports live progress as exact, then estimated while the game logs no position", () => {
    const zwift = new ZwiftAdapter<Message>();
    expect(zwift.live(T0)).toEqual({});
    zwift.onFile({ progress: fit(T0, 60, 600, 36), writeIntervalS: 38, fileMtimeMs: T0 }, T0 + 60_000);
    expect(zwift.live(T0 + 65_000).progress).toMatchObject({ quality: "exact", value: { distanceM: 650, speedKmh: 36 } });
    expect(zwift.live(T0 + 60_000 + 5 * 60_000).progress?.quality).toBe("estimated");
    expect(zwift.live(T0 + 60_000 + 16 * 60_000)).toEqual({});
  });

  it("stops when the rider goes back to the menu without saving, and starts again with the next write", () => {
    const zwift = new ZwiftAdapter<Message>();
    zwift.onFile({ progress: fit(T0, 600, 6000, 36), writeIntervalS: 38, fileMtimeMs: T0 }, T0 + 600_000);
    const end = zwift.onRideClosed(true, T0 + 605_000);
    expect(end?.progress?.distanceM).toBeCloseTo(6050);
    expect(end?.progress?.speedKmh).toBe(0);
    expect(zwift.onRideClosed(true, T0 + 607_000)).toBeUndefined();
    expect(zwift.tick(T0 + 660_000)).toBeUndefined();
    zwift.onRideClosed(false, T0 + 661_000);
    // Another ride, or the same one: only its file says.
    expect(zwift.tick(T0 + 662_000)).toBeUndefined();
    const next = T0 + 660_000;
    zwift.onFile({ progress: fit(next, 40, 300, 36), writeIntervalS: 38, fileMtimeMs: next }, next + 41_000);
    expect(zwift.tick(next + 42_000)?.progress).toMatchObject({ rideStartMs: next, distanceM: 320 });
  });

  it("ends the ride where it was last known once Zwift is closed, and starts again with the next write", () => {
    const zwift = new ZwiftAdapter<Message>();
    const message = (progress: GameProgress): Message => ({ progress, writeIntervalS: 38, fileMtimeMs: T0 });
    expect(zwift.onGameClosed()).toBeUndefined();
    zwift.onFile(message(fit(T0, 600, 6000, 36)), T0 + 600_000);
    zwift.onPositions([600, 608, 616].map((s) => ({ atMs: T0 + s * 1000, x: (s - 600) * 1000, y: 0, z: 0 })));
    expect(zwift.tick(T0 + 640_000)?.progress?.estimated).toBe(true);
    const end = zwift.onGameClosed();
    expect(end?.progress).toMatchObject({ speedKmh: 0, saved: true, cut: true, lastSampleMs: T0 + 616_000 });
    expect(end?.progress?.distanceM).toBeCloseTo(6160);
    expect(zwift.tick(T0 + 641_000)).toBeUndefined();
    expect(zwift.onGameClosed()).toBeUndefined();
    zwift.onFile(message(fit(T0, 650, 6500, 36)), T0 + 650_000);
    expect(zwift.tick(T0 + 651_000)?.progress?.distanceM).toBeCloseTo(6510);
  });

  it("does not say cut short a ride the rider ended before closing Zwift", () => {
    const zwift = new ZwiftAdapter<Message>();
    zwift.onFile({ progress: fit(T0, 600, 6000, 36), writeIntervalS: 38, fileMtimeMs: T0 }, T0 + 600_000);
    expect(zwift.onRideClosed(true, T0 + 610_000)?.progress).toMatchObject({ saved: true });
    expect(zwift.onGameClosed()).toBeUndefined();
    const saved = zwift.onFile({ progress: { ...fit(T0, 600, 6000, 36), saved: true }, writeIntervalS: 38, fileMtimeMs: T0 }, T0 + 701_000);
    expect(saved?.progress?.cut).toBeUndefined();
  });

  it.each([2, 20])("ends a ride cut short by a crash where the game last wrote it, opened again %i min later", (minutes) => {
    const zwift = new ZwiftAdapter<Message>();
    zwift.onFile({ progress: fit(T0, 600, 6000, 36), writeIntervalS: 38, fileMtimeMs: T0 }, T0 + 600_000);
    zwift.onPositions([{ atMs: T0 + 600_000, x: 0, y: 0, z: 0 }, { atMs: T0 + 608_000, x: 8000, y: 0, z: 0 }]);
    const end = zwift.onRideClosed(true, T0 + 608_000 + minutes * 60_000);
    expect(end?.progress).toMatchObject({ rideStartMs: T0, speedKmh: 0, saved: true, estimated: false });
    expect(end?.progress?.distanceM).toBeCloseTo(6080);
  });

  it("tells a ride cut short by the game from one the rider ended, even saved at the next launch", () => {
    const ended = (opened: boolean) => {
      const zwift = new ZwiftAdapter<Message>();
      const message = (progress: GameProgress): Message => ({ progress, writeIntervalS: 38, fileMtimeMs: T0 });
      zwift.onFile(message(fit(T0, 600, 6000, 36)), T0 + 600_000);
      const end = zwift.onRideClosed(true, T0 + 700_000, opened);
      const saved = zwift.onFile(message({ ...fit(T0, 600, 6000, 36), saved: true }), T0 + 701_000);
      return [end, saved].map((m) => m?.progress?.cut === true);
    };
    expect(ended(true)).toEqual([true, true]);
    expect(ended(false)).toEqual([false, false]);
  });

  it("describes what Zwift offers", () => {
    expect(bestQuality(ZWIFT_CAPABILITIES.progress)).toBe("exact");
    expect(bestQuality(ZWIFT_CAPABILITIES.grade)).toBe("none");
    expect(bestQuality(ZWIFT_CAPABILITIES.courseProfile)).toBe("estimated");
    expect(ZWIFT_CAPABILITIES.courseProfile[0]?.untested).toBe(true);
    expect(ZWIFT_CAPABILITIES.ridersNearby.every((s) => s.optional)).toBe(true);
  });

  it("stops at the ride the game saved, and ignores the files of earlier rides", () => {
    const zwift = new ZwiftAdapter<Message>();
    const message = (progress: GameProgress): Message => ({ progress, writeIntervalS: 38, fileMtimeMs: T0 });
    zwift.onFile(message(fit(T0, 600, 6000, 36)), T0 + 600_000);
    const saved = message({ ...fit(T0, 640, 6400, 36), saved: true });
    expect(zwift.onFile(saved, T0 + 641_000)).toBe(saved);
    // The distance does not go on by itself between two rides.
    expect(zwift.tick(T0 + 660_000)).toBeUndefined();
    // The recovery copy of the ride that is over.
    expect(zwift.onFile(message(fit(T0, 600, 6000, 36)), T0 + 661_000)).toBeUndefined();
    const next = T0 + 900_000;
    expect(zwift.onFile(message(fit(next, 40, 300, 36)), next + 41_000)?.progress?.rideStartMs).toBe(next);
    expect(zwift.onFile(message(fit(T0, 600, 6000, 36)), next + 42_000)).toBeUndefined();
    expect(zwift.tick(next + 43_000)?.progress?.rideStartMs).toBe(next);
  });
});
