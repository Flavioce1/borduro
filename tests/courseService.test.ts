import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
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
});
