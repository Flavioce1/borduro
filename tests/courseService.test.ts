import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CourseService } from "../app/main/course";
import type { CourseMessage } from "../app/shared/api";
import { altitudeAt } from "../src/race/course";
import type { Sample } from "../src/types";
import { LEADIN_M, LOOP_M, loopRideAltitude, rideOnRoad } from "./fixtures/syntheticCourse";

const FIT_EPOCH_S = 631_065_600;

/** A saved FIT file with one record per sample: timestamp, altitude, distance, speed, power. */
function fitFile(startMs: number, samples: readonly Sample[]): Buffer {
  const definition = Buffer.from([0x40, 0, 0, 20, 0, 5, 253, 4, 0x86, 2, 2, 0x84, 5, 4, 0x86, 6, 2, 0x84, 7, 2, 0x84]);
  const records = samples.map((s) => {
    const b = Buffer.alloc(15);
    b.writeUInt8(0x00, 0);
    b.writeUInt32LE(Math.round(startMs / 1000 + s.t) - FIT_EPOCH_S, 1);
    b.writeUInt16LE(Math.round(((s.altitudeM ?? 0) + 500) * 5), 5);
    b.writeUInt32LE(Math.round((s.distanceM ?? 0) * 100), 7);
    b.writeUInt16LE(Math.round(((s.speedKmh ?? 0) / 3.6) * 1000), 11);
    b.writeUInt16LE(s.power, 13);
    return b;
  });
  const data = Buffer.concat([definition, ...records]);
  const header = Buffer.alloc(14);
  header.writeUInt8(14, 0);
  header.writeUInt8(0x20, 1);
  header.writeUInt16LE(2132, 2);
  header.writeUInt32LE(data.length, 4);
  header.write(".FIT", 8, "ascii");
  return Buffer.concat([header, data, Buffer.alloc(2)]);
}

const two = (n: number) => String(n).padStart(2, "0");
const fileName = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}.fit`;
const clock = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;

/** A made-up log: the header, then the route set a few seconds before the ride starts. */
function logFor(start: Date, name = "Test Loop", end = new Date(start.getTime() + 3 * 3_600_000)): string {
  const set = new Date(start.getTime() - 20_000);
  const date = `${set.getFullYear()}-${two(set.getMonth() + 1)}-${two(set.getDate())}`;
  return [
    `[${clock(new Date(set.getTime() - 60_000))}] Log Time: ${clock(new Date(set.getTime() - 60_000))} ${date}`,
    `[${clock(set)}] INFO LEVEL: [Route] RouteComputer route-set routeHash=1 worldId=1 route=  ${name}`,
    `[${clock(set)}] INFO LEVEL: [Route] Route stats: ${LOOP_M * 100}cm long with ${LEADIN_M * 100}cm leadin and 15000cm ascent`,
    `[${clock(end)}] INFO LEVEL: done`,
  ].join("\n");
}

let dir: string | undefined;
afterEach(() => {
  vi.restoreAllMocks();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function setup() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "borduro-course-"));
  const activities = path.join(dir, "Zwift", "Activities");
  const logs = path.join(dir, "Zwift", "Logs");
  fs.mkdirSync(activities, { recursive: true });
  fs.mkdirSync(logs, { recursive: true });
  return { activities, logs, indexFile: path.join(dir, "userData", "course-index.json") };
}

describe("CourseService", () => {
  it("builds the profile of the route set now from an earlier ride on it, then from the ride under way", async () => {
    const { activities, logs, indexFile } = setup();
    // An earlier ride: one lap and a bit, matched to its route by an old log.
    const past = new Date(2026, 2, 10, 18, 0, 0);
    fs.writeFileSync(path.join(activities, fileName(past)), fitFile(past.getTime(), rideOnRoad((d) => loopRideAltitude(d), { distanceM: LEADIN_M + LOOP_M + 200 })));
    fs.writeFileSync(path.join(logs, "Log (old 1).txt"), logFor(past));
    // A ride on another route, with its own log: left out.
    const other = new Date(2026, 2, 11, 18, 0, 0);
    fs.writeFileSync(path.join(activities, fileName(other)), fitFile(other.getTime(), rideOnRoad(() => 30, { distanceM: 12_000 })));
    fs.writeFileSync(path.join(logs, "Log (old 2).txt"), logFor(other, "Elsewhere"));

    const now = new Date(2026, 2, 14, 21, 55, 30);
    let nowMs = now.getTime() - 60_000;
    const sent: (CourseMessage | undefined)[] = [];
    const service = new CourseService({ activitiesDir: activities, indexFile, weightKg: () => 72, send: (m) => sent.push(m), nowMs: () => nowMs });

    // Before the ride: the route is set in Log.txt.
    service.onLog(logFor(now), nowMs);
    await service.scan();
    await new Promise((r) => setTimeout(r, 0));
    const before = sent[sent.length - 1];
    expect(before?.route.name).toBe("Test Loop");
    expect(before?.rideStartMs).toBeUndefined();
    expect(before?.profile?.confidence).toBe("medium");
    expect(before?.profile?.rides).toBe(1);
    expect(altitudeAt(before?.profile as NonNullable<CourseMessage["profile"]>, LEADIN_M + 4000)).toBeCloseTo(60, 0);
    expect(before?.road).toBeUndefined();

    // The index keeps the earlier ride's route once its log is gone.
    const index = JSON.parse(fs.readFileSync(indexFile, "utf8")) as { rides: Record<string, { route?: { name: string } }> };
    expect(index.rides[fileName(past)]?.route?.name).toBe("Test Loop");
    expect(index.rides[fileName(other)]?.route?.name).toBe("Elsewhere");

    // The ride starts: 6 km ridden, enough to check the earlier ride and calibrate the speed.
    nowMs = now.getTime() + 15 * 60_000;
    const samples = rideOnRoad((d) => loopRideAltitude(d), { distanceM: LEADIN_M + 5000, seed: 4 });
    service.onRide(path.join(activities, fileName(now)), now.getTime(), samples);
    const during = sent[sent.length - 1];
    expect(during?.rideStartMs).toBe(now.getTime());
    expect(during?.profile?.confidence).toBe("high");
    expect(during?.profile?.rides).toBe(2);
    expect(during?.road?.speedRatio).toBeGreaterThan(1);
    expect(during?.calibratedS).toBeGreaterThan(180);
  });

  it("leaves the file of a ride no log covers unread, until one does", async () => {
    const { activities, logs, indexFile } = setup();
    const past = new Date(2026, 2, 10, 18, 0, 0);
    const file = path.join(activities, fileName(past));
    fs.writeFileSync(file, fitFile(past.getTime(), rideOnRoad((d) => loopRideAltitude(d), { distanceM: LEADIN_M + LOOP_M + 200 })));
    const read = vi.spyOn(fs.promises, "readFile");
    const reads = () => read.mock.calls.filter(([name]) => name === file).length;
    const scan = async () => {
      await new CourseService({ activitiesDir: activities, indexFile, weightKg: () => 72, send: () => undefined }).scan();
      const index = JSON.parse(fs.readFileSync(indexFile, "utf8")) as { rides: Record<string, { route?: { name: string } }> };
      return index.rides[fileName(past)];
    };

    expect(await scan()).toMatchObject({ startMs: past.getTime() });
    await scan();
    expect(reads()).toBe(0);
    fs.writeFileSync(path.join(logs, "Log (old 1).txt"), logFor(past));
    expect((await scan())?.route?.name).toBe("Test Loop");
    await scan();
    expect(reads()).toBe(1);
  });

  it("sends nothing for a route nobody rode, and the route only", async () => {
    const { activities, indexFile } = setup();
    const now = new Date(2026, 2, 14, 21, 55, 30);
    const sent: (CourseMessage | undefined)[] = [];
    const service = new CourseService({ activitiesDir: activities, indexFile, weightKg: () => undefined, send: (m) => sent.push(m), nowMs: () => now.getTime() });
    service.onLog(logFor(now, "Never Ridden"), now.getTime());
    await service.scan();
    await new Promise((r) => setTimeout(r, 0));
    expect(sent[sent.length - 1]).toEqual({
      route: { name: "Never Ridden", worldId: 1, routeM: LOOP_M, leadinM: LEADIN_M },
      finish: { finishM: LEADIN_M + LOOP_M, nominalM: LEADIN_M + LOOP_M, basis: "nominal", completions: 0 },
    });
  });

  it("keeps where the game ended the route, and places the next ride's finish there", async () => {
    const { activities, logs, indexFile } = setup();
    // An earlier ride whose log follows it to "Route complete", 300 m before lead-in + length.
    const past = new Date(2026, 2, 10, 18, 0, 0);
    const samples = rideOnRoad((d) => loopRideAltitude(d), { distanceM: LEADIN_M + LOOP_M + 200 });
    const at = (d: number) => samples.find((s) => (s.distanceM ?? 0) >= d) as Sample;
    const line = (s: Sample, text: string) => `[${clock(new Date(past.getTime() + s.t * 1000))}] ${text}`;
    const leadin = at(LEADIN_M);
    const half = at(LEADIN_M + LOOP_M / 2);
    const done = at(LEADIN_M + LOOP_M - 300);
    const log = logFor(past).split("\n");
    log.splice(
      log.length - 1,
      0,
      line(leadin, "INFO LEVEL: [Route] RouteProgressInfo() Completed Leadin:   Test Loop, 12"),
      line(leadin, '[Route] Hit checkpoint 1 out of 20 on route: "  Test Loop"'),
      line(half, '[Route] Hit checkpoint 10 out of 20 on route: "  Test Loop"'),
      line(done, "INFO LEVEL: [Route] Route complete (checkpoints hit: 1.00%)"),
      line(done, '[Route] Hit checkpoint 20 out of 20 on route: "  Test Loop"'),
      line(done, "INFO LEVEL: [Route] RouteProgressInfo() Crossed finish line,   Test Loop"),
    );
    fs.writeFileSync(path.join(activities, fileName(past)), fitFile(past.getTime(), samples));
    fs.writeFileSync(path.join(logs, "Log (old 1).txt"), log.join("\n"));

    const now = new Date(2026, 2, 14, 21, 55, 30);
    const sent: (CourseMessage | undefined)[] = [];
    const service = new CourseService({ activitiesDir: activities, indexFile, weightKg: () => 72, send: (m) => sent.push(m), nowMs: () => now.getTime() - 60_000 });
    service.onLog(logFor(now), now.getTime() - 60_000);
    await service.scan();
    await new Promise((r) => setTimeout(r, 0));

    const index = JSON.parse(fs.readFileSync(indexFile, "utf8")) as { rides: Record<string, { finish?: { n: number; finishM: number } }> };
    expect(index.rides[fileName(past)]?.finish?.n).toBe(20);
    expect(index.rides[fileName(past)]?.finish?.finishM).toBeCloseTo(done.distanceM as number, -1);
    const finish = sent[sent.length - 1]?.finish;
    expect(finish?.basis).toBe("learned");
    expect(finish?.finishM).toBeCloseTo(done.distanceM as number, -1);
    expect(finish?.nominalM).toBe(LEADIN_M + LOOP_M);
  });

  it("gives at every moment of an evening what it would give if it started there", async () => {
    const { activities, logs, indexFile } = setup();
    const hilly = rideOnRoad((d) => loopRideAltitude(d), { distanceM: LEADIN_M + LOOP_M + 3000 });
    const flat = rideOnRoad(() => 30, { distanceM: 9000, seed: 5 });
    const first = new Date(2026, 2, 14, 19, 0, 0);
    const second = new Date(2026, 2, 14, 20, 0, 0);
    const third = new Date(2026, 2, 14, 21, 0, 0);
    const checkpoints = (start: Date, count: number, name = "Test Loop") =>
      Array.from({ length: count }, (_, i) => `[${clock(new Date(start.getTime() + (150 + 60 * i) * 1000))}] [Route] Hit checkpoint ${i + 1} out of 20 on route: "  ${name}"`);
    const header = `[18:50:00] Log Time: 18:50:00 2026-03-14`;
    const routeSet = (start: Date, name?: string) => logFor(start, name, start).split("\n").slice(1);

    let nowMs = first.getTime() - 60_000;
    let weightKg: number | undefined = 72;
    let log: [string, number] | undefined;
    let ride: Parameters<CourseService["onRide"]> | undefined;
    const options = { activitiesDir: activities, indexFile, weightKg: () => weightKg, send: () => undefined, nowMs: () => nowMs };
    const service = new CourseService(options);
    const same = async (): Promise<CourseMessage | undefined> => {
      await service.scan();
      const starting = new CourseService(options);
      if (log) starting.onLog(...log);
      await starting.scan();
      if (ride) starting.onRide(...ride);
      expect(service.current()).toEqual(starting.current());
      return service.current();
    };
    const onLog = (...lines: string[]) => {
      nowMs += 2000;
      log = [lines.join("\n"), nowMs];
      service.onLog(...log);
      return same();
    };
    const onRide = (start: Date, samples: readonly Sample[]) => {
      nowMs = start.getTime() + (samples.at(-1) as Sample).t * 1000;
      ride = [path.join(activities, fileName(start)), start.getTime(), samples];
      service.onRide(...ride);
      return same();
    };

    // The route is set, then ridden, the log ahead of the ride file.
    expect((await onLog(header, ...routeSet(first)))?.profile).toBeUndefined();
    for (const [seconds, hit] of [[300, 2], [900, 11], [hilly.length, 20]] as const) {
      expect((await onRide(first, hilly.slice(0, seconds)))?.rideStartMs).toBe(first.getTime());
      for (const more of [0, 1]) expect((await onLog(header, ...routeSet(first), ...checkpoints(first, hit - 1 + more)))?.finish?.checkpoint?.k).toBe(hit - 1 + more);
    }
    const lighter = (await same())?.road?.speedRatio;
    weightKg = 90;
    expect((await same())?.road?.speedRatio).not.toBe(lighter);
    weightKg = undefined;
    expect((await same())?.road).toBeUndefined();
    weightKg = 72;

    // The log is cut, then started again without the route, then says that the rider changes route on the way.
    expect((await onLog(header, ...routeSet(first)))?.finish?.checkpoint).toBeUndefined();
    expect(await onLog(header)).toBeUndefined();
    expect((await onLog(header, ...routeSet(first), ...routeSet(new Date(first.getTime() + 600_000), "Elsewhere")))?.route.name).toBe("Elsewhere");
    await onLog(header, ...routeSet(first), ...checkpoints(first, 20));
    // An event gives the route its own lead-in.
    expect((await onLog(header, ...routeSet(first).map((l) => l.replace(`${LEADIN_M * 100}cm leadin`, "120000cm leadin"))))?.profile?.route.leadinM).toBe(1200);
    // The ride file is shorter, then another ride under the same name, then as it was.
    expect((await onRide(first, hilly.slice(0, 700)))?.profile?.passes).toBe(1);
    expect((await onRide(first, flat))?.profile?.lap.altM[200]).toBeCloseTo(30, 0);
    await onRide(first, hilly);

    // Saved, it is an earlier ride for the next one on the route.
    fs.writeFileSync(path.join(activities, fileName(first)), fitFile(first.getTime(), hilly));
    fs.writeFileSync(path.join(logs, "Log.txt"), log?.[0] ?? "");
    service.onRide(path.join(activities, fileName(first)), first.getTime(), hilly, false);
    ride = undefined;
    expect(await same()).toMatchObject({ route: { name: "Test Loop" }, profile: { rides: 1 } });
    const ridden = [header, ...routeSet(first), ...checkpoints(first, 20)];
    expect((await onLog(...ridden, ...routeSet(new Date(second.getTime() - 600_000), "Elsewhere")))?.profile).toBeUndefined();
    const both = [...ridden, ...routeSet(second)];
    expect((await onLog(...both))?.profile?.rides).toBe(1);
    expect((await onRide(second, hilly.slice(0, 300)))?.profile?.rides).toBe(2);
    await onLog(...both, ...checkpoints(second, 3));
    // A ride of another day turns up in the folder, is written again shorter, and goes away.
    const day = new Date(2026, 2, 10, 18, 0, 0);
    const older = path.join(activities, fileName(day));
    fs.writeFileSync(path.join(logs, "Log (old 1).txt"), logFor(day));
    for (const [seconds, passes] of [[hilly.length, 5], [800, 4]] as const) {
      fs.writeFileSync(older, fitFile(day.getTime(), hilly.slice(0, seconds)));
      service.onNewRide();
      expect((await same())?.profile).toMatchObject({ rides: 3, passes });
    }
    fs.rmSync(older);
    service.onNewRide();
    expect((await same())?.profile?.rides).toBe(2);
    // The computer's clock is set back by an hour, then a third ride goes on another route.
    nowMs -= 3_600_000;
    await same();
    nowMs += 3_600_000;
    await onLog(...both, ...routeSet(third, "Elsewhere"));
    expect((await onRide(third, flat))?.profile?.rides).toBe(1);
  });

  it("goes over the whole ride and the earlier ones when the ride file is read, not each time the log changes", async () => {
    const { activities, logs, indexFile } = setup();
    const past = new Date(2026, 2, 10, 18, 0, 0);
    fs.writeFileSync(path.join(activities, fileName(past)), fitFile(past.getTime(), rideOnRoad((d) => loopRideAltitude(d), { distanceM: LEADIN_M + LOOP_M + 200 })));
    fs.writeFileSync(path.join(logs, "Log (old 1).txt"), logFor(past));
    const start = new Date(2026, 2, 14, 21, 0, 0);
    let read = 0;
    const samples = rideOnRoad((d) => loopRideAltitude(d), { distanceM: LEADIN_M + 5000, seed: 4 }).map(({ altitudeM, ...s }): Sample => ({
      ...s, get altitudeM() { read += 1; return altitudeM; },
    }));
    const service = new CourseService({ activitiesDir: activities, indexFile, weightKg: () => 72, send: () => undefined, nowMs: () => start.getTime() + 900_000 });
    service.onLog(logFor(start, "Test Loop", start), start.getTime());
    await service.scan();

    service.onRide(path.join(activities, fileName(start)), start.getTime(), samples);
    const once = read;
    const profile = service.current()?.profile;
    expect(profile).toMatchObject({ rides: 2, confidence: "high" });
    let log = logFor(start, "Test Loop", start);
    for (let k = 1; k <= 20; k++) {
      log += `\n[21:10:${two(k)}] [Route] Hit checkpoint ${k} out of 90 on route: "  Test Loop"`;
      service.onLog(log, start.getTime() + k * 1000);
      expect(service.current()?.finish?.checkpoint).toEqual({ k, n: 90 });
      expect(service.current()?.profile).toBe(profile);
    }
    expect(read).toBe(once);
    service.onRide(path.join(activities, fileName(start)), start.getTime(), [...samples]);
    expect(read).toBe(2 * once);
  });

  it("knows the finish of a ride the game never saved once the next one is recorded", async () => {
    const { activities, logs, indexFile } = setup();
    // Ridden to a finish 300 m before lead-in + length, then left without saving, or cut short by a crash.
    const first = new Date(2026, 2, 14, 18, 0, 0);
    const samples = rideOnRoad((d) => loopRideAltitude(d), { distanceM: LEADIN_M + LOOP_M + 200 });
    const line = (atM: number, text: string) => {
      const t = samples.find((s) => (s.distanceM ?? 0) >= atM)?.t ?? 0;
      return `[${clock(new Date(first.getTime() + t * 1000))}] ${text}`;
    };
    const log = logFor(first).split("\n");
    log.splice(
      log.length - 1,
      0,
      line(LEADIN_M, '[Route] Hit checkpoint 1 out of 20 on route: "  Test Loop"'),
      line(LEADIN_M + LOOP_M - 300, "INFO LEVEL: [Route] Route complete (checkpoints hit: 1.00%)"),
    );
    const file = path.join(activities, fileName(first));
    fs.writeFileSync(file, fitFile(first.getTime(), samples));
    fs.writeFileSync(path.join(logs, "Log.txt"), log.join("\n"));

    const next = new Date(first.getTime() + 2 * 3_600_000);
    const service = new CourseService({ activitiesDir: activities, indexFile, weightKg: () => 72, send: () => undefined, nowMs: () => next.getTime() + 60_000 });
    service.onLog(log.join("\n"), next.getTime());
    service.onRide(file, first.getTime(), samples);
    await service.scan();

    service.onRide(path.join(activities, fileName(next)), next.getTime(), samples.slice(0, 40));
    await service.scan();
    expect(service.current()).toMatchObject({ rideStartMs: next.getTime(), finish: { basis: "learned", completions: 0 } });
    expect(Math.abs((service.current()?.finish?.finishM ?? 0) - (LEADIN_M + LOOP_M - 300))).toBeLessThan(15);
  });

  it("runs scans one at a time and runs one more scan when rides arrive during a scan", async () => {
    const { activities, logs, indexFile } = setup();
    const firstRide = new Date(2026, 2, 10, 18, 0, 0);
    const secondRide = new Date(2026, 2, 12, 18, 0, 0);
    fs.writeFileSync(path.join(activities, fileName(firstRide)), fitFile(firstRide.getTime(), rideOnRoad((d) => loopRideAltitude(d), { distanceM: LEADIN_M + LOOP_M + 200 })));
    fs.writeFileSync(path.join(logs, "Log (old 1).txt"), logFor(firstRide));

    const realReaddir = fs.promises.readdir.bind(fs.promises);
    let inFlight = 0;
    let maxInFlight = 0;
    let calls = 0;
    let releaseFirst!: () => void;
    const firstEntered = new Promise<void>((resolve) => {
      vi.spyOn(fs.promises, "readdir").mockImplementation((async (p: fs.PathLike, ...args: unknown[]) => {
        if (String(p) !== activities) return (realReaddir as (...a: unknown[]) => Promise<unknown>)(p, ...args);
        calls += 1;
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
          if (calls === 1) {
            resolve();
            await new Promise<void>((r) => {
              releaseFirst = r;
            });
          }
          return await (realReaddir as (...a: unknown[]) => Promise<unknown>)(p, ...args);
        } finally {
          inFlight -= 1;
        }
      }) as typeof fs.promises.readdir);
    });

    const service = new CourseService({ activitiesDir: activities, indexFile, weightKg: () => 72, send: () => undefined });
    const scanPromise = service.scan();
    await firstEntered;

    // Three rides arrive while the first scan is paused.
    fs.writeFileSync(path.join(activities, fileName(secondRide)), fitFile(secondRide.getTime(), rideOnRoad(() => 40, { distanceM: 12_000 })));
    fs.writeFileSync(path.join(logs, "Log (old 2).txt"), logFor(secondRide, "Second Loop"));
    service.onNewRide();
    service.onNewRide();
    service.onNewRide();

    // Let the microtasks run while the first scan is still paused.
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toBe(1);
    expect(maxInFlight).toBe(1);

    releaseFirst();
    await scanPromise;
    await new Promise((r) => setTimeout(r, 20));

    expect(calls).toBe(2);
    expect(maxInFlight).toBe(1);
    const index = JSON.parse(fs.readFileSync(indexFile, "utf8")) as { rides: Record<string, { route?: { name: string } }> };
    expect(index.rides[fileName(firstRide)]?.route?.name).toBe("Test Loop");
    expect(index.rides[fileName(secondRide)]?.route?.name).toBe("Second Loop");
  });

  it("serializes concurrent saves and writes each to a unique temp file", async () => {
    const { activities, logs, indexFile } = setup();
    const past = new Date(2026, 2, 10, 18, 0, 0);
    fs.writeFileSync(path.join(activities, fileName(past)), fitFile(past.getTime(), rideOnRoad((d) => loopRideAltitude(d), { distanceM: LEADIN_M + LOOP_M + 200 })));
    fs.writeFileSync(path.join(logs, "Log (old 1).txt"), logFor(past));

    const service = new CourseService({ activitiesDir: activities, indexFile, weightKg: () => 72, send: () => undefined });
    await service.scan();

    const realRename = fs.promises.rename.bind(fs.promises);
    const tempFiles: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    let releaseFirstWrite!: () => void;
    let firstWriteEnteredResolve!: () => void;
    const firstWriteEntered = new Promise<void>((r) => {
      firstWriteEnteredResolve = r;
    });

    vi.spyOn(fs.promises, "rename").mockImplementation(async (from: fs.PathLike, to: fs.PathLike) => {
      const source = String(from);
      if (!source.startsWith(`${indexFile}.`)) return realRename(from, to);
      tempFiles.push(source);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        if (tempFiles.length === 1) {
          firstWriteEnteredResolve();
          await new Promise<void>((r) => {
            releaseFirstWrite = r;
          });
        }
        return await realRename(from, to);
      } finally {
        inFlight -= 1;
      }
    });

    const internal = service as unknown as { index: { rides: Record<string, unknown> }; save(): Promise<void> };
    const longer = JSON.parse(fs.readFileSync(indexFile, "utf8")) as { rides: Record<string, unknown> };
    internal.index = { ...longer, rides: { ...longer.rides } };
    const firstSave = internal.save();
    await firstWriteEntered;

    // A second, shorter save starts while the first is writing.
    internal.index = { version: 1, rides: {} } as never;
    const secondSave = internal.save();
    await new Promise((r) => setTimeout(r, 10));

    expect(maxInFlight).toBe(1);
    releaseFirstWrite();
    await Promise.all([firstSave, secondSave]);

    expect(tempFiles).toHaveLength(2);
    expect(tempFiles[0]).not.toBe(`${indexFile}.tmp`);
    expect(tempFiles[1]).not.toBe(`${indexFile}.tmp`);
    expect(new Set(tempFiles).size).toBe(2);
    expect(JSON.parse(fs.readFileSync(indexFile, "utf8"))).toEqual({ version: 1, rides: {} });
    expect(fs.readdirSync(path.dirname(indexFile))).toEqual([path.basename(indexFile)]);
  });

  it("keeps indexed rides when the activities folder cannot be read or is missing", async () => {
    const { activities, logs, indexFile } = setup();
    const past = new Date(2026, 2, 10, 18, 0, 0);
    fs.writeFileSync(path.join(activities, fileName(past)), fitFile(past.getTime(), rideOnRoad((d) => loopRideAltitude(d), { distanceM: LEADIN_M + LOOP_M + 200 })));
    fs.writeFileSync(path.join(logs, "Log (old 1).txt"), logFor(past));

    const first = new CourseService({ activitiesDir: activities, indexFile, weightKg: () => 72, send: () => undefined });
    await first.scan();
    // The old log is gone: the index is the only record of this ride's route.
    fs.rmSync(path.join(logs, "Log (old 1).txt"));

    const now = new Date(2026, 2, 14, 21, 55, 30);
    const realReaddir = fs.promises.readdir.bind(fs.promises);
    const spy = vi.spyOn(fs.promises, "readdir").mockImplementation((async (p: fs.PathLike, ...args: unknown[]) => {
      if (String(p) === activities) throw Object.assign(new Error("permission denied"), { code: "EACCES" });
      return (realReaddir as (...a: unknown[]) => Promise<unknown>)(p, ...args);
    }) as typeof fs.promises.readdir);

    const onError = new CourseService({ activitiesDir: activities, indexFile, weightKg: () => 72, send: () => undefined, nowMs: () => now.getTime() - 60_000 });
    onError.onLog(logFor(now), now.getTime() - 60_000);
    await onError.scan();
    expect(JSON.parse(fs.readFileSync(indexFile, "utf8")).rides[fileName(past)]?.route?.name).toBe("Test Loop");
    expect(onError.current()?.profile?.rides).toBe(1);

    // Missing activities folder (ENOENT) must also preserve the index.
    spy.mockRestore();
    fs.rmSync(activities, { recursive: true, force: true });
    const onMissing = new CourseService({ activitiesDir: activities, indexFile, weightKg: () => 72, send: () => undefined, nowMs: () => now.getTime() - 60_000 });
    onMissing.onLog(logFor(now), now.getTime() - 60_000);
    await onMissing.scan();
    expect(JSON.parse(fs.readFileSync(indexFile, "utf8")).rides[fileName(past)]?.route?.name).toBe("Test Loop");
    expect(onMissing.current()?.profile?.rides).toBe(1);
  });

  it("still knows the routes ridden before the game changed folder, and keeps them while that folder cannot be read", async () => {
    const { activities: former, logs: formerLogs, indexFile } = setup();
    // Not there yet: the game creates it with its first ride.
    const activities = path.join(path.dirname(indexFile), "..", "Local", "Zwift", "Activities");
    const past = new Date(2026, 2, 10, 18, 0, 0);
    fs.writeFileSync(path.join(former, fileName(past)), fitFile(past.getTime(), rideOnRoad((d) => loopRideAltitude(d), { distanceM: LEADIN_M + LOOP_M + 200 })));
    fs.writeFileSync(path.join(formerLogs, "Log.txt"), logFor(past));

    const now = new Date(2026, 2, 14, 21, 55, 30);
    const options = { activitiesDir: activities, earlierDirs: [former], indexFile, weightKg: () => 72, send: () => undefined, nowMs: () => now.getTime() - 60_000 };
    const service = new CourseService(options);
    service.onLog(logFor(now), now.getTime() - 60_000);
    await service.scan();
    expect(service.current()?.profile?.rides).toBe(1);

    fs.rmSync(former, { recursive: true, force: true });
    const without = new CourseService(options);
    without.onLog(logFor(now), now.getTime() - 60_000);
    await without.scan();
    expect(without.current()?.profile?.rides).toBe(1);
  });

  it("drops indexed rides confirmed absent when the activities folder is read", async () => {
    const { activities, logs, indexFile } = setup();
    const firstRide = new Date(2026, 2, 10, 18, 0, 0);
    const secondRide = new Date(2026, 2, 12, 18, 0, 0);
    fs.writeFileSync(path.join(activities, fileName(firstRide)), fitFile(firstRide.getTime(), rideOnRoad((d) => loopRideAltitude(d), { distanceM: LEADIN_M + LOOP_M + 200 })));
    fs.writeFileSync(path.join(activities, fileName(secondRide)), fitFile(secondRide.getTime(), rideOnRoad(() => 40, { distanceM: 12_000 })));
    fs.writeFileSync(path.join(logs, "Log (old 1).txt"), logFor(firstRide));
    fs.writeFileSync(path.join(logs, "Log (old 2).txt"), logFor(secondRide, "Second Loop"));

    const service = new CourseService({ activitiesDir: activities, indexFile, weightKg: () => 72, send: () => undefined });
    await service.scan();

    fs.rmSync(path.join(activities, fileName(firstRide)));
    service.onNewRide();
    // The scan just started: a fixed delay is too short on a slow machine.
    await service.scan();

    const index = JSON.parse(fs.readFileSync(indexFile, "utf8")) as { rides: Record<string, { route?: { name: string } }> };
    expect(index.rides[fileName(firstRide)]).toBeUndefined();
    expect(index.rides[fileName(secondRide)]?.route?.name).toBe("Second Loop");
  });
});
