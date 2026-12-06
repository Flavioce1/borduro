/**
 * Measures the course profile and the time to the finish on the road (src/race/course.ts, timeToFinish.ts)
 * against the old estimate, distance left ÷ the speed of the last 5 minutes.
 *
 * Route matching: each ride is matched to its route through the game's logs, cut into laps, and every lap is
 * compared with the other passes over the same route (RMS altitude difference after realignment).
 *
 * Time to the finish: at 10, 5, 3, 2 and 1 km from the end of each ride, the time actually taken is compared with
 * - the old estimate (distance ÷ 5-minute speed);
 * - the course method at the power the rider then averaged to the end (what the model gives with the right power);
 * - the course method at the power of the last 5 minutes (what "keep this up" would give).
 * The profile comes from the other rides on the same route when there are any (leave one out), else from the ride
 * itself; the speed ratio is fitted on the ride up to that point only.
 *
 * Usage:
 *   npx tsx scripts/course-benchmark.ts --synthetic
 *   npx tsx scripts/course-benchmark.ts --weight <kg> <Zwift/Activities folder> [--logs <Zwift/Logs folder>]
 * Prints aggregate figures only, never a ride's data, date or route name.
 */
import fs from "node:fs";
import path from "node:path";
import { parseFitDetailed } from "../src/history/fit";
import { calibrationPoints, DEFAULT_RIDE_PARAMS } from "../src/game/virtualSpeed";
import { altitudeAt, buildCourse, lapPasses, sameRoute, trackAt, trackFromSamples, type AltitudeTrack, type RideOnRoute, type RouteKey } from "../src/race/course";
import { averageSpeed } from "../src/race/gameProgress";
import { parseRouteLog, rideStartFromFileName, routeOfRide, type RouteLog } from "../src/race/routeLog";
import { calibrateSpeed, finishClock } from "../src/race/timeToFinish";
import type { Sample } from "../src/types";
import { finishAltitude, FINISH_ROUTE_M, LEADIN_M, LOOP_M, loopRideAltitude, rideOnRoad } from "../tests/fixtures/syntheticCourse";
import { GAME_PHYSICS } from "../tests/fixtures/syntheticRide";

const args = process.argv.slice(2);
const synthetic = args.includes("--synthetic");
const valueOf = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const weightKg = synthetic ? GAME_PHYSICS.riderKg : Number(valueOf("--weight"));
const inputs = args.filter((a, i) => !a.startsWith("--") && !["--weight", "--logs"].includes(args[i - 1] ?? ""));
if (!synthetic && (!(weightKg > 0) || inputs.length !== 1)) {
  console.error("Usage: npx tsx scripts/course-benchmark.ts --synthetic | --weight <kg> <Zwift/Activities folder> [--logs <folder>]");
  process.exit(1);
}

interface Ride {
  route: RouteKey;
  samples: Sample[];
  track: AltitudeTrack;
}

async function loadRides(): Promise<{ rides: Ride[]; files: number; unmatched: number }> {
  if (synthetic) {
    const loop: RouteKey = { name: "Synthetic Loop", routeM: LOOP_M, leadinM: LEADIN_M };
    const hill: RouteKey = { name: "Synthetic Hill", routeM: FINISH_ROUTE_M, leadinM: 0 };
    const specs = [
      { route: loop, altitude: (d: number) => loopRideAltitude(d), distanceM: LEADIN_M + 2 * LOOP_M },
      { route: loop, altitude: (d: number) => loopRideAltitude(d), distanceM: LEADIN_M + 3 * LOOP_M },
      { route: hill, altitude: finishAltitude, distanceM: FINISH_ROUTE_M },
      { route: hill, altitude: finishAltitude, distanceM: FINISH_ROUTE_M },
    ];
    const rides = specs.map((s, i) => {
      const samples = rideOnRoad(s.altitude, { distanceM: s.distanceM, powerW: 200 + 25 * i, seed: i + 1, noiseM: 0.3 });
      return { route: s.route, samples, track: trackFromSamples(samples) as AltitudeTrack };
    });
    return { rides, files: rides.length, unmatched: 0 };
  }
  const dir = inputs[0] as string;
  const logsDir = valueOf("--logs") ?? path.join(path.dirname(dir), "Logs");
  const logs: RouteLog[] = fs
    .readdirSync(logsDir)
    .filter((n) => /^Log(?: \(old \d+\))?\.txt$/i.test(n))
    .flatMap((n) => parseRouteLog(fs.readFileSync(path.join(logsDir, n), "utf8")) ?? []);
  const rides: Ride[] = [];
  let files = 0;
  let unmatched = 0;
  for (const name of fs.readdirSync(dir).sort()) {
    const startMs = rideStartFromFileName(name);
    const file = path.join(dir, name);
    if (startMs === undefined || fs.statSync(file).size < 10_240) continue;
    files += 1;
    const { samples } = await parseFitDetailed(fs.readFileSync(file)).catch(() => ({ samples: [] as Sample[] }));
    const lastT = samples[samples.length - 1]?.t;
    const route = lastT === undefined ? undefined : routeOfRide(logs, startMs, startMs + lastT * 1000);
    const track = route && trackFromSamples(samples);
    if (!route || !track) {
      unmatched += 1;
      continue;
    }
    rides.push({ route, samples, track });
  }
  return { rides, files, unmatched };
}

const pct = (x: number) => `${(100 * x).toFixed(1)} %`;
function stats(xs: readonly number[]): string {
  if (xs.length === 0) return "n/a";
  const abs = xs.map(Math.abs).sort((a, b) => a - b);
  const at = (q: number) => abs[Math.min(abs.length - 1, Math.floor(q * abs.length))] as number;
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  return `median |error| ${pct(at(0.5))}, p90 ${pct(at(0.9))}, mean signed ${pct(mean)} (n=${xs.length})`;
}
const median = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.floor((s.length - 1) / 2)] as number) : NaN;
};

const { rides, files, unmatched } = await loadRides();
const params = { ...DEFAULT_RIDE_PARAMS, riderKg: weightKg };

// Route matching: how well the laps of one route agree, within a ride and across rides.
const groups: Ride[][] = [];
for (const ride of rides) {
  const group = groups.find((g) => sameRoute((g[0] as Ride).route, ride.route));
  if (group) group.push(ride);
  else groups.push([ride]);
}
const confidences: Record<string, number> = { high: 0, medium: 0, low: 0 };
const crossRms: number[] = [];
for (const group of groups) {
  const past: RideOnRoute[] = group.map((r) => ({ route: r.route, track: r.track }));
  const c = buildCourse({ route: (group[0] as Ride).route }, past);
  if (!c) continue;
  confidences[c.confidence] = (confidences[c.confidence] ?? 0) + 1;
  // Each lap against the merged profile, where both are known.
  for (const r of group) {
    for (const lap of lapPasses(r.track, r.route.leadinM, r.route.routeM)) {
      let sum = 0;
      let n = 0;
      for (let i = 0; i < lap.altM.length; i++) {
        const routeM = lap.fromM + i * lap.stepM;
        const a = trackAt(c.lap, routeM);
        if (a === undefined) continue;
        sum += ((lap.altM[i] as number) - a) ** 2;
        n += 1;
      }
      if (n > 50) crossRms.push(Math.sqrt(sum / n));
    }
  }
}

// Time to the finish, before and after.
const rows: { old: number; mean: number; recent: number; rising: boolean; otherRides: boolean }[] = [];
for (const ride of rides) {
  const withD = ride.samples.filter((s) => typeof s.distanceM === "number");
  const last = withD[withD.length - 1];
  if (!last) continue;
  const others = rides.filter((r) => r !== ride && sameRoute(r.route, ride.route));
  for (const remKm of [10, 5, 3, 2, 1]) {
    const atD = (last.distanceM as number) - remKm * 1000;
    if (atD < 3000) continue;
    const i = withD.findIndex((s) => (s.distanceM as number) >= atD);
    const here = withD[i];
    if (!here) continue;
    const sofar = withD.slice(0, i + 1);
    const fit = calibrateSpeed(calibrationPoints(sofar), params);
    if (!fit) continue;
    const reference = others.length > 0 ? others : [ride];
    const own = trackFromSamples(sofar);
    const course = buildCourse(
      { route: ride.route, ...(own && { track: own }) },
      reference.map((r) => ({ route: r.route, track: r.track })),
    );
    if (!course || course.confidence === "low") continue;
    const clock = finishClock(course, here.distanceM as number, last.distanceM as number, { params, speedRatio: fit.ratio });
    if (!clock) continue;
    const actual = last.t - here.t;
    if (!(actual > 0)) continue;
    const rest = withD.slice(i);
    const meanPower = rest.reduce((s, x) => s + x.power, 0) / rest.length;
    const recent = sofar.filter((s) => s.t >= here.t - 300);
    const recentPower = recent.reduce((s, x) => s + x.power, 0) / recent.length;
    const oldS = (remKm * 1000) / (averageSpeed(sofar, 300) / 3.6);
    const gain = (altitudeAt(course, last.distanceM as number) ?? 0) - (altitudeAt(course, here.distanceM as number) ?? 0);
    rows.push({
      old: (oldS - actual) / actual,
      mean: (clock(meanPower) - actual) / actual,
      recent: (clock(recentPower) - actual) / actual,
      rising: gain / (remKm * 1000) > 0.01,
      otherRides: others.length > 0,
    });
  }
}

console.log(`${synthetic ? "Synthetic rides" : "Ride files"}: ${files}, matched to a route: ${rides.length}, unmatched: ${unmatched}`);
console.log(`Routes: ${groups.length}, with two rides or more: ${groups.filter((g) => g.length > 1).length}`);
console.log(`Profiles: ${confidences.high} high, ${confidences.medium} medium, ${confidences.low} low (passes disagree)`);
console.log(`Lap vs merged profile, RMS altitude: median ${median(crossRms).toFixed(1)} m over ${crossRms.length} laps\n`);
for (const [name, keep] of [
  ["All points", () => true],
  ["Rising finish (over 1 % on average)", (r: (typeof rows)[number]) => r.rising],
  ["Profile from other rides only", (r: (typeof rows)[number]) => r.otherRides],
] as const) {
  const sel = rows.filter(keep);
  if (sel.length === 0) continue;
  console.log(name);
  console.log(`  distance ÷ 5-min speed           ${stats(sel.map((r) => r.old))}`);
  console.log(`  course, power to the end         ${stats(sel.map((r) => r.mean))}`);
  console.log(`  course, power of the last 5 min  ${stats(sel.map((r) => r.recent))}`);
}
