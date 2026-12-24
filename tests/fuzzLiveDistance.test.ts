import { describe, expect, it } from "vitest";
import { ZwiftAdapter } from "../src/game/zwift";
import type { GameProgress } from "../src/race/gameProgress";
import { LiveDistance } from "../src/race/liveDistance";
import { parseLogPositions, type PositionPoint } from "../src/race/zwiftOdometer";
import { forSeeds, type Random } from "./fixtures/random";

const T0 = new Date(2026, 11, 6, 10, 0, 0).getTime();

interface Second {
  nowMs: number;
  position?: PositionPoint;
  file?: GameProgress;
}

/** A ride second by second, with what Zwift writes: positions that can stop for minutes, a file now and then. */
function ride(random: Random, seconds: number): Second[] {
  const fileEveryS = random.pick([38, 40, 600]);
  const logged = random.chance(0.75);
  const ridden = [0];
  let speed = random.next() * 12;
  let target = speed;
  let heading = 0;
  let x = 0;
  let y = 0;
  let silentUntil = 0;
  return Array.from({ length: seconds }, (_, t) => {
    const nowMs = T0 + t * 1000;
    if (random.chance(0.02)) target = random.pick([0, 3, 7, 10, 13, 20]);
    if (random.chance(0.003)) silentUntil = t + random.pick([15, 30, 90, 400]);
    speed += Math.max(-0.7, Math.min(0.5, target - speed));
    heading += (random.next() - 0.5) * 0.3;
    x += speed * Math.cos(heading);
    y += speed * Math.sin(heading);
    const distanceM = (ridden.at(-1) as number) + speed;
    ridden.push(distanceM);
    const averageKmh = (over: number) => (3.6 * (distanceM - (ridden.at(-1 - over) ?? 0))) / Math.min(over, t + 1);
    return {
      nowMs,
      ...(logged && t % 8 === 0 && t >= silentUntil && { position: { atMs: nowMs, x: Math.round(x * 100), y: Math.round(y * 100), z: 0 } }),
      ...(t > 0 && t % fileEveryS === 0 && {
        file: { distanceM, speedKmh: speed * 3.6, trendSpeedKmh: averageKmh(300), lastSampleMs: nowMs, rideStartMs: T0 },
      }),
    };
  });
}

describe("live distance", () => {
  it("moves on at the speed it shows, never back nor by a jump, until Zwift writes something", async () => {
    await forSeeds(150, (random) => {
      const live = new LiveDistance();
      let before: GameProgress | undefined;
      for (const { nowMs, position, file } of ride(random, 900)) {
        if (position) live.onPosition(position);
        if (file) live.onFit(file);
        const now = live.estimate(nowMs);
        if (now && !(now.distanceM >= 0 && now.speedKmh >= 0 && now.trendSpeedKmh >= 0 && now.distanceM < 1e6)) expect(now).toBe("a distance and speeds");
        if (now && before && !position && !file) {
          const riddenM = now.distanceM - before.distanceM;
          const speeds = [before.speedKmh / 3.6, now.speedKmh / 3.6];
          if (riddenM < Math.min(...speeds) - 0.001 || riddenM > Math.max(...speeds) + 0.001) expect({ before, now }).toBe("one second apart");
        }
        before = now;
      }
    });
  });

  it("does not jump when the file gets 20 s old, for a rider who sprints after a climb", () => {
    const live = new LiveDistance();
    live.onFit({ distanceM: 10_000, speedKmh: 60, trendSpeedKmh: 24, lastSampleMs: T0, rideStartMs: T0 - 1_800_000 });
    expect(live.estimate(T0 + 20_000)?.distanceM).toBeCloseTo(10_333, 0);
    // It read 10,140 m here: 193 m back in one second.
    expect(live.estimate(T0 + 21_000)?.distanceM).toBeCloseTo(10_340, 0);
  });

  it("is the same whether the log is read whole every time, twice, or line by line", async () => {
    await forSeeds(40, (random) => {
      const [whole, lines] = [new ZwiftAdapter(), new ZwiftAdapter()];
      const points: PositionPoint[] = [];
      let lastFile: GameProgress | undefined;
      for (const { nowMs, position, file } of ride(random, 600)) {
        if (position) {
          points.push(position);
          lines.onPositions([position]);
        }
        if (random.chance(0.05)) whole.onPositions(points);
        if (file) {
          whole.onPositions(points);
          lines.onFile({ progress: { ...file }, writeIntervalS: 38 }, nowMs);
          // The first file of a ride starts from scratch: the log is read again after it.
          if (!lastFile) lines.onPositions(points);
          whole.onFile({ progress: { ...file }, writeIntervalS: 38 }, nowMs);
          lastFile = file;
        } else if (lastFile && random.chance(0.05)) whole.onFile({ progress: { ...lastFile }, writeIntervalS: 38 }, nowMs);
      }
      whole.onPositions(points);
      const endMs = T0 + 601_000;
      const [a, b] = [whole.tick(endMs)?.progress, lines.tick(endMs)?.progress];
      expect(a?.estimated).toBe(b?.estimated);
      expect(a?.distanceM ?? 0).toBeCloseTo(b?.distanceM ?? 0, 6);
      expect(a?.trendSpeedKmh ?? 0).toBeCloseTo(b?.trendSpeedKmh ?? 0, 6);
    });
  });
});

describe("positions in Zwift's log", () => {
  const two = (n: number) => String(n).padStart(2, "0");

  it("come back as written, over midnight and whatever is between them", async () => {
    await forSeeds(600, (random) => {
      const nowMs = new Date(2026, random.int(0, 11), random.int(1, 28), random.int(0, 23), random.int(0, 59), random.int(0, 59)).getTime();
      // From the last line to the first, a game left open for days, with lines a few seconds out of order.
      let atMs = nowMs;
      const written = Array.from({ length: random.int(0, 30) }, () => ({
        atMs: (atMs -= random.pick([8, 8, random.int(-30, 600), random.int(0, 20 * 3600)]) * 1000),
        x: random.int(-2_000_000, 2_000_000),
        y: random.int(-50_000, 200_000),
        z: random.int(-2_000_000, 2_000_000),
      }))
        .reverse()
        // The hour that comes twice when the clocks go back: the log does not say which one it is.
        .filter(({ atMs }) => new Date(atMs).setMinutes(new Date(atMs).getMinutes()) === atMs);
      const log = written.map(({ atMs, x, y, z }) => {
        const at = new Date(atMs);
        const hour = random.chance(0.5) ? two(at.getHours()) : String(at.getHours());
        const other = random.chance(0.3) ? `[${two(at.getHours())}:${two(at.getMinutes())}:00] [INFO] FPS ${random.int(0, 99)}, 1, 2${random.pick(["\n", "\r\n"])}` : "";
        return `${other}[${hour}:${two(at.getMinutes())}:${two(at.getSeconds())}] FPS ${(random.next() * 200).toFixed(2)}, ${String(x).padStart(random.int(0, 8))}, ${String(y).padStart(6)}, ${z}`;
      });
      expect(parseLogPositions(log.join(random.pick(["\n", "\r\n"])), nowMs)).toEqual(written);
    });
  });

  it("are finite numbers, in a damaged log", async () => {
    await forSeeds(600, (random) => {
      const line = (s: number) => `[10:${two(Math.floor(s / 60))}:${two(s % 60)}] FPS 60.00, ${random.int(-99_999, 99_999)},  9846, ${random.int(-99_999, 99_999)}`;
      const log = random.damageText(Array.from({ length: 20 }, (_, i) => line(i * 8)).join("\n"));
      for (const p of parseLogPositions(log, T0 + 200_000)) {
        for (const n of [p.atMs, p.x, p.y, p.z]) expect(Number.isFinite(n)).toBe(true);
      }
    });
  });
});
