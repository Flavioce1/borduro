/**
 * Replays saved rides against their game logs and measures the remaining distance Borduro would show, against the
 * game's own finish ("Route complete" in Log.txt), at 5, 2 and 1 km to go and when the game logs the finish.
 *
 * - before: the finish at lead-in + length (the race distance filled in from the route);
 * - after, first ride on the route: src/race/routeFinish.ts with the other rides on the same route as history
 *   (leave one out), the log and the ride file read as they were at that moment (the file lags FILE_LAG_S);
 * - after, ride again: the same, with this ride's own record as the history, which is what the next ride on the
 *   route gets (an upper bound: the same day, the same start).
 * A race is the laps the game logged complete; its finish is the last of them.
 *
 * Usage:
 *   npx tsx scripts/finish-benchmark.ts <Zwift/Activities folder> [--logs <Zwift/Logs folder>] [--names]
 * Without --names the routes are numbered, so the output carries no route name or date.
 */
import fs from "node:fs";
import path from "node:path";
import { parseFitDetailed } from "../src/history/fit";
import { sameRoute, type RouteKey } from "../src/race/course";
import {
  estimateFinish,
  FinishLine,
  finishRecord,
  learnedFinish,
  nominalFinishM,
  rideCheckpoints,
  rideMetresAt,
  type FinishRecord,
} from "../src/race/routeFinish";
import { parseRouteLog, rideOnLog, rideStartFromFileName, type RouteLog, type RouteProgressEvent } from "../src/race/routeLog";
import type { Sample } from "../src/types";

const args = process.argv.slice(2);
const valueOf = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const inputs = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--logs");
if (inputs.length !== 1) {
  console.error("Usage: npx tsx scripts/finish-benchmark.ts <Zwift/Activities folder> [--logs <folder>] [--names]");
  process.exit(1);
}
const names = args.includes("--names");
/** The ride file is written about every 40 s: the anchors of the last 40 s are not mapped yet. */
const FILE_LAG_S = 40;
/** Log.txt is read every 2 s. */
const LOG_LAG_S = 2;

interface Ride {
  route: RouteKey;
  samples: Sample[];
  firstRecordMs: number;
  progress: RouteProgressEvent[];
  /** Ride metres of each "Route complete". */
  laps: number[];
  record?: FinishRecord;
}

const dir = inputs[0] as string;
const logsDir = valueOf("--logs") ?? path.join(path.dirname(dir), "Logs");
const logs: RouteLog[] = fs
  .readdirSync(logsDir)
  .filter((n) => /^Log(?: \(old \d+\))?\.txt$/i.test(n))
  .flatMap((n) => parseRouteLog(fs.readFileSync(path.join(logsDir, n), "utf8")) ?? []);

const rides: Ride[] = [];
for (const name of fs.readdirSync(dir).sort()) {
  const startMs = rideStartFromFileName(name);
  const file = path.join(dir, name);
  if (startMs === undefined || fs.statSync(file).size < 10_240) continue;
  const { startMs: firstRecordMs, samples } = await parseFitDetailed(fs.readFileSync(file)).catch(() => ({ startMs: undefined, samples: [] as Sample[] }));
  const lastT = samples[samples.length - 1]?.t;
  if (firstRecordMs === undefined || lastT === undefined) continue;
  const on = rideOnLog(logs, startMs, startMs + lastT * 1000, firstRecordMs + lastT * 1000);
  if (!on) continue;
  const route: RouteKey = { name: on.route.name, ...(on.route.worldId !== undefined && { worldId: on.route.worldId }), routeM: on.route.routeM, leadinM: on.route.leadinM };
  const all = rideCheckpoints(on.progress, samples, firstRecordMs);
  const laps = all.completionsM.filter((d): d is number => d !== null);
  if (laps.length === 0) continue;
  const record = finishRecord(route, all);
  rides.push({ route, samples, firstRecordMs, progress: on.progress, laps, ...(record && { record }) });
}

/** Remaining distance shown at ride time `t` (s), with `history` as the earlier rides on the route. */
function shownAfter(ride: Ride, history: readonly FinishRecord[], tS: number): number {
  const raceLaps = ride.laps.length;
  const prefill = learnedFinish(ride.route, history) ?? nominalFinishM(ride.route);
  const lapM = history.find((r) => r.lapM !== undefined)?.lapM ?? ride.route.routeM;
  const raceEndM = prefill + (raceLaps - 1) * lapM;
  const line = new FinishLine();
  let state = { correctionM: 0, finished: false };
  // The engine updates every second; every 5 s of ride time is enough to follow the correction rate, plus `tS` itself.
  const steps = Array.from({ length: Math.floor(tS / 5) + 1 }, (_, i) => i * 5);
  if (steps[steps.length - 1] !== tS) steps.push(tS);
  for (const s of steps) {
    const nowMs = ride.firstRecordMs + s * 1000;
    const events = ride.progress.filter((e) => e.atMs <= nowMs - LOG_LAG_S * 1000);
    const known = ride.samples.filter((x) => x.t <= s - FILE_LAG_S);
    const live = rideCheckpoints(events, known, ride.firstRecordMs);
    state = line.update(ride.route, estimateFinish(ride.route, live, history), raceEndM, nowMs);
  }
  if (state.finished) return 0;
  const here = rideMetresAt(ride.samples, ride.firstRecordMs, ride.firstRecordMs + tS * 1000) ?? 0;
  return Math.max(0, raceEndM + state.correctionM - here);
}

const tAt = (ride: Ride, d: number) => ride.samples.find((s) => (s.distanceM ?? -1) >= d)?.t;
const fmt = (m: number | undefined) => (m === undefined ? "  n/a" : `${m >= 0 ? "+" : ""}${Math.round(m)}`.padStart(5));

console.log(`Rides with a logged finish: ${rides.length}`);
console.log("Error of the remaining distance shown, metres (shown - true), at 5 km / 2 km / 1 km to go / the finish\n");
const groups: Ride[][] = [];
for (const r of rides) {
  const g = groups.find((x) => sameRoute((x[0] as Ride).route, r.route));
  if (g) g.push(r);
  else groups.push([r]);
}
groups.forEach((group, gi) => {
  for (const ride of group) {
    const label = names ? ride.route.name : `route ${gi + 1}`;
    const endM = ride.laps[ride.laps.length - 1] as number;
    const nominalEnd = nominalFinishM(ride.route) + (ride.laps.length - 1) * ride.route.routeM;
    const others = group.filter((r) => r !== ride && r.record).map((r) => r.record as FinishRecord);
    const own = ride.record ? [ride.record] : [];
    const rows = { before: [] as (number | undefined)[], first: [] as (number | undefined)[], again: [] as (number | undefined)[] };
    for (const toGo of [5000, 2000, 1000, 0]) {
      const d = endM - toGo;
      const t = toGo === 0 ? (ride.progress.filter((e) => e.kind === "complete").at(-1)!.atMs - ride.firstRecordMs) / 1000 + LOG_LAG_S : tAt(ride, d);
      if (t === undefined || d < 0) {
        rows.before.push(undefined);
        rows.first.push(undefined);
        rows.again.push(undefined);
        continue;
      }
      const here = rideMetresAt(ride.samples, ride.firstRecordMs, ride.firstRecordMs + t * 1000) ?? d;
      const truth = Math.max(0, endM - here);
      rows.before.push(Math.max(0, nominalEnd - here) - truth);
      rows.first.push(shownAfter(ride, others, t) - truth);
      rows.again.push(shownAfter(ride, own, t) - truth);
    }
    console.log(
      `${label}: lead-in ${(ride.route.leadinM / 1000).toFixed(2)} km, length ${(ride.route.routeM / 1000).toFixed(2)} km, ${ride.laps.length} lap(s); ` +
        `game finish at ${(endM / 1000).toFixed(2)} km, lead-in + length gives ${(nominalEnd / 1000).toFixed(2)} km`,
    );
    for (const [k, v] of [["before", rows.before], ["after, first ride", rows.first], ["after, ride again", rows.again]] as const) {
      console.log(`  ${k.padEnd(18)} ${v.map(fmt).join("  ")}`);
    }
  }
});
