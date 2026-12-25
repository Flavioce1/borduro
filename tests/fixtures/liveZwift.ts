import fs from "node:fs";
import path from "node:path";
import { VirtualRide } from "../../src/game/virtualSpeed";
import type { Sample } from "../../src/types";
import { loopRideAltitude, LOOP_M } from "./syntheticCourse";
import { GAME_PHYSICS } from "./syntheticRide";

const FIT_EPOCH_S = 631_065_600;

/** A route of the simulated game. */
export interface SimRoute {
  name: string;
  leadinM: number;
  /** Lap length written in Log.txt. */
  routeM: number;
  /** Ride metres where the game really ends the first lap: not always lead-in + length (see src/race/routeFinish.ts). */
  firstFinishM: number;
  checkpoints: number;
  /** Altitude (m) along the ride, in ride metres; without it, that of the 10 km loop of syntheticCourse.ts. */
  altitude?: (rideM: number) => number;
}

const altitudeOn = (route: SimRoute, rideM: number) => route.altitude?.(rideM) ?? loopRideAltitude(rideM, route.leadinM);
/** Grade (%) under the rider, over 10 m. */
const gradeOn = (route: SimRoute, rideM: number) => (altitudeOn(route, rideM + 5) - altitudeOn(route, rideM - 5)) * 10;

/** A 10 km loop the game ends where its log says: at lead-in + length. */
export const PLAIN_LOOP: SimRoute = { name: "Made-up Loop", leadinM: 1000, routeM: LOOP_M, firstFinishM: 11_000, checkpoints: 50 };
/** The same loop, but the game ends the lap 520 m early, as it does on Douce France. */
export const EARLY_LOOP: SimRoute = { ...PLAIN_LOOP, name: "Early Loop", firstFinishM: 10_480 };

const two = (n: number) => String(n).padStart(2, "0");
const clock = (ms: number) => {
  const d = new Date(ms);
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
};
const day = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};
export const rideFileName = (ms: number) => `${day(ms)}-${clock(ms).replaceAll(":", "-")}.fit`;

/** The ride file: timestamp, altitude, heart rate, cadence, distance, speed, power. Size 0 until the ride is saved. */
function fitBytes(startMs: number, samples: readonly Sample[], recording: boolean): Buffer {
  const definition = Buffer.from([0x40, 0, 0, 20, 0, 7, 253, 4, 0x86, 2, 2, 0x84, 3, 1, 0x02, 4, 1, 0x02, 5, 4, 0x86, 6, 2, 0x84, 7, 2, 0x84]);
  const size = 17;
  const records = Buffer.alloc(size * samples.length);
  samples.forEach((s, i) => {
    const at = i * size;
    records.writeUInt32LE(startMs / 1000 + s.t - FIT_EPOCH_S, at + 1);
    records.writeUInt16LE(Math.round(((s.altitudeM ?? 0) + 500) * 5), at + 5);
    records.writeUInt8(s.hr ?? 0, at + 7);
    records.writeUInt8(s.cadence ?? 0, at + 8);
    records.writeUInt32LE(Math.round((s.distanceM ?? 0) * 100), at + 9);
    records.writeUInt16LE(Math.round(((s.speedKmh ?? 0) / 3.6) * 1000), at + 13);
    records.writeUInt16LE(s.power, at + 15);
  });
  const data = Buffer.concat([definition, records]);
  const header = Buffer.alloc(14);
  header.writeUInt8(14, 0);
  header.writeUInt8(0x20, 1);
  header.writeUInt16LE(2132, 2);
  header.writeUInt32LE(recording ? 0 : data.length, 4);
  header.write(".FIT", 8, "ascii");
  return Buffer.concat([header, data, recording ? Buffer.alloc(0) : Buffer.alloc(2)]);
}

const FIT_WRITE_S = 40;
const RECOVERY_WRITE_S = 600;
const POSITION_LOG_S = 8;

/**
 * A stand-in for Zwift: it writes the same files as the game, at the same pace, while a made-up ride goes on.
 * - Activities/<date>.fit, rewritten every 40 s, its header declaring no data until the ride is saved;
 * - Activities/inProgressActivity.fit, every 10 minutes;
 * - Logs/Log.txt: a position every 8 s, the route set, the checkpoints and "Route complete".
 *
 * What it cannot show is how the real game behaves: field tests stay needed (docs/FIELD-TESTS.md).
 */
export class LiveZwift {
  readonly activitiesDir: string;
  readonly logFile: string;
  private log: string[] = [];
  private oldLogs = 0;
  private route: SimRoute | undefined;
  private startMs: number | undefined;
  private samples: Sample[] = [];
  private physics = new VirtualRide({ ...GAME_PHYSICS });
  private checkpointsHit = 0;
  private laps = 0;
  private file = "";
  /** Share of the air drag the group ahead takes off, from 0 (alone) to 1. */
  draft = 0;
  /** The game is late to write: nothing reaches the disk until this is over, then its next write has everything. */
  late = false;

  constructor(dir: string, private readonly onWrite: (file: string) => void) {
    this.activitiesDir = path.join(dir, "Zwift", "Activities");
    this.logFile = path.join(dir, "Zwift", "Logs", "Log.txt");
    fs.mkdirSync(this.activitiesDir, { recursive: true });
    fs.mkdirSync(path.dirname(this.logFile), { recursive: true });
  }

  /** The distance on the game's own display (ride metres). */
  get distanceM(): number {
    return this.samples.at(-1)?.distanceM ?? 0;
  }

  get lastSample(): Sample | undefined {
    return this.samples.at(-1);
  }

  /** The distance left on the game's display, for a race of `laps` laps. */
  toGoM(laps = 1): number {
    const r = this.route as SimRoute;
    return Math.max(0, r.firstFinishM + (laps - 1) * r.routeM - this.distanceM);
  }

  /** The game is started: it keeps its last log under another name and begins a new one. */
  open(nowMs: number): void {
    if (this.log.length > 0) fs.renameSync(this.logFile, path.join(path.dirname(this.logFile), `Log (old ${++this.oldLogs}).txt`));
    this.log = [`[${clock(nowMs)}] Log Time: ${clock(nowMs)} ${day(nowMs)}`];
    this.writeLog(nowMs);
  }

  /** The game is started again, after it was closed or crashed: it opens on its menu. */
  reopen(nowMs: number): void {
    this.open(nowMs);
    this.line(nowMs, "INFO LEVEL: [GameState] ZSF_LOADING -> ZSF_DROPIN_SCREEN");
    this.writeLog(nowMs);
  }

  chooseRoute(route: SimRoute, nowMs: number): void {
    this.route = route;
    this.line(nowMs, `INFO LEVEL: [Route] Setting Route:   ${route.name}`);
    this.line(nowMs, `INFO LEVEL: [Route] RouteComputer route-set routeHash=1 worldId=1 route=  ${route.name}`);
    this.line(nowMs, `INFO LEVEL: [Route] Route stats: ${route.routeM * 100}.000000cm long with ${route.leadinM * 100}.000000cm leadin and 7500.000000cm ascent`);
    this.writeLog(nowMs);
  }

  startRide(nowMs: number): void {
    this.startMs = nowMs;
    this.samples = [];
    this.physics = new VirtualRide({ ...GAME_PHYSICS });
    this.checkpointsHit = 0;
    this.laps = 0;
    this.file = path.join(this.activitiesDir, rideFileName(nowMs));
  }

  /**
   * One second of riding at `power`; writes whatever the game would write at that moment. The speed is the one given,
   * else what the game's physics make of the power on that road.
   */
  ride(nowMs: number, power: number, speedMs?: number, hr = 150, cadence = 90): void {
    const route = this.route as SimRoute;
    const t = (nowMs - (this.startMs as number)) / 1000;
    const speed = speedMs ?? this.speedFrom(power, route);
    const distanceM = this.samples.length === 0 ? 0 : speedMs === undefined ? this.physics.distanceM : this.distanceM + speed;
    this.samples.push({ t, power, hr, cadence, speedKmh: speed * 3.6, distanceM, altitudeM: Math.round(altitudeOn(route, distanceM) * 5) / 5 });
    let logged = this.logProgress(nowMs, route, distanceM);
    if (t % POSITION_LOG_S === 0) {
      const p = position(distanceM, route);
      this.line(nowMs, `FPS 60.00, ${String(p.x).padStart(7)}, ${String(p.y).padStart(6)}, ${String(p.z).padStart(7)}`);
      logged = true;
    }
    if (logged) this.writeLog(nowMs);
    if (t > 0 && t % FIT_WRITE_S === 0) this.write(this.file, fitBytes(this.startMs as number, this.samples, true), nowMs);
    if (t > 0 && t % RECOVERY_WRITE_S === 0) this.write(path.join(this.activitiesDir, "inProgressActivity.fit"), fitBytes(this.startMs as number, this.samples, true), nowMs);
  }

  /** The speed after one more second at `power` on the road under the rider, from a standstill at the first one. */
  private speedFrom(power: number, route: SimRoute): number {
    this.physics.distanceM = this.distanceM;
    this.physics.params.cda = GAME_PHYSICS.cda * (1 - this.draft);
    if (this.samples.length > 0) for (let i = 0; i < 10; i++) this.physics.step(power, gradeOn(route, this.physics.distanceM), 0.1);
    return this.physics.speedMs;
  }

  /** The rider brakes for a second: coasting alone, a rider on the flat takes more than a minute to stop. */
  brake(): void {
    this.physics.speedMs = Math.max(0, this.physics.speedMs - 2.5);
  }

  /** The rider ends the ride: the file gets its size, as a finished activity. */
  saveRide(nowMs: number): void {
    this.write(this.file, fitBytes(this.startMs as number, this.samples, false), nowMs);
  }

  /** The rider goes back to the menu without saving the ride: the game writes nothing more of it. */
  leaveRide(nowMs: number): void {
    this.line(nowMs, "INFO LEVEL: [GameState] ZSF_RIDE -> ZSF_DROPIN_SCREEN");
    this.writeLog(nowMs);
  }

  /** The rider opens a ride from the menu. */
  openRide(nowMs: number): void {
    this.line(nowMs, "INFO LEVEL: [GameState] ZSF_DROPIN_SCREEN -> ZSF_RIDE");
    this.writeLog(nowMs);
  }

  private logProgress(nowMs: number, route: SimRoute, distanceM: number): boolean {
    const n = route.checkpoints;
    // Checkpoint 1 ends the lead-in, checkpoint N is the finish; the ones between are evenly spread.
    const lapStart = this.laps === 0 ? route.leadinM : route.firstFinishM + (this.laps - 1) * route.routeM;
    const lapEnd = route.firstFinishM + this.laps * route.routeM;
    let logged = false;
    while (this.checkpointsHit < n && distanceM >= lapStart + ((lapEnd - lapStart) * this.checkpointsHit) / (n - 1)) {
      this.checkpointsHit += 1;
      logged = true;
      if (this.checkpointsHit === 1 && this.laps === 0) this.line(nowMs, `INFO LEVEL: [Route] RouteProgressInfo() Completed Leadin:   ${route.name}, 1`);
      if (this.checkpointsHit === n) this.line(nowMs, "INFO LEVEL: [Route] Route complete (checkpoints hit: 1.00%)");
      this.line(nowMs, `[Route] Hit checkpoint ${this.checkpointsHit} out of ${n} on route: "  ${route.name}"`);
      if (this.checkpointsHit === n) this.line(nowMs, `INFO LEVEL: [Route] RouteProgressInfo() Crossed finish line,   ${route.name}`);
    }
    if (this.checkpointsHit === n) {
      this.laps += 1;
      this.checkpointsHit = 0;
    }
    return logged;
  }

  private line(nowMs: number, text: string): void {
    this.log.push(`[${clock(nowMs)}] ${text}`);
  }

  private writeLog(nowMs: number): void {
    this.write(this.logFile, this.log.join("\n") + "\n", nowMs);
  }

  private write(file: string, content: Buffer | string, nowMs: number): void {
    if (this.late) return;
    fs.writeFileSync(file, content);
    fs.utimesSync(file, nowMs / 1000, nowMs / 1000);
    this.onWrite(file);
  }
}

/** Where the rider is in the game world (cm): a straight lead-in, then a round loop. */
function position(rideM: number, route: SimRoute): { x: number; y: number; z: number } {
  const y = Math.round(altitudeOn(route, rideM) * 100);
  if (rideM < route.leadinM) return { x: Math.round((rideM - route.leadinM) * 100), y, z: 0 };
  const radius = route.routeM / (2 * Math.PI);
  const angle = (rideM - route.leadinM) / radius;
  return { x: Math.round(radius * Math.sin(angle) * 100), y, z: Math.round(radius * (1 - Math.cos(angle)) * 100) };
}
