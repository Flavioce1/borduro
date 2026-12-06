/**
 * Measures how far the power-to-speed model (src/game/virtualSpeed.ts) is from a game's own speed and
 * distance, the error a sensors-only estimate would make.
 *
 * For each ride, three figures:
 * - defaults: the model with its default drag and rolling resistance;
 * - same ride: CdA and Crr fitted on the first half, error on the second half;
 * - other rides: CdA and Crr fitted on all the other rides, error on this one (what the calibration hook
 *   would give on the next ride).
 * The grade comes from the ride file's altitude; "no grade" shows the error when the trainer reports none.
 *
 * Usage:
 *   npx tsx scripts/virtual-speed-benchmark.ts --synthetic
 *   npx tsx scripts/virtual-speed-benchmark.ts --weight <kg> <ride.fit | folder>...
 * Prints errors only, never the rides' data.
 */
import fs from "node:fs";
import path from "node:path";
import { parseFit } from "../src/history/fit";
import {
  calibrationPoints,
  DEFAULT_RIDE_PARAMS,
  evaluateModel,
  fitResistance,
  type CalibrationPoint,
  type ModelError,
  type RideParams,
} from "../src/game/virtualSpeed";
import { GAME_PHYSICS, syntheticRide } from "../tests/fixtures/syntheticRide";

const args = process.argv.slice(2);
const synthetic = args.includes("--synthetic");
const weightAt = args.indexOf("--weight");
const weightKg = synthetic ? GAME_PHYSICS.riderKg : Number(args[weightAt + 1]);
const inputs = args.filter((a, i) => !a.startsWith("--") && i !== weightAt + 1);
if (!synthetic && (!(weightKg > 0) || inputs.length === 0)) {
  console.error("Usage: npx tsx scripts/virtual-speed-benchmark.ts --synthetic | --weight <kg> <ride.fit | folder>...");
  process.exit(1);
}

async function loadRides(): Promise<{ name: string; points: CalibrationPoint[] }[]> {
  if (synthetic) {
    return [1, 2, 3, 4].map((seed) => ({ name: `synthetic ${seed}`, points: calibrationPoints(syntheticRide({ seed })) }));
  }
  const files = inputs.flatMap((input) =>
    fs.statSync(input).isDirectory()
      ? fs
          .readdirSync(input)
          // inProgressActivity.fit is a copy of a ride already in the folder: counting it twice would skew the fit.
          .filter((n) => n.toLowerCase().endsWith(".fit") && n.toLowerCase() !== "inprogressactivity.fit")
          .map((n) => path.join(input, n))
      : [input],
  );
  const rides = [];
  for (const [i, file] of files.entries()) {
    const points = calibrationPoints(await parseFit(fs.readFileSync(file)).catch(() => []));
    // Rides of less than 10 minutes, or without speed and altitude, tell nothing.
    if (points.length >= 600) rides.push({ name: `ride ${i + 1}`, points });
  }
  return rides;
}

const base: RideParams = { ...DEFAULT_RIDE_PARAMS, riderKg: weightKg };
const rides = await loadRides();
const fmt = (e: ModelError | undefined) =>
  e ? `${(e.distanceError * 100).toFixed(1).padStart(6)} % distance, ${e.speedMaeKmh.toFixed(1).padStart(4)} km/h speed` : "      n/a";
const summary: Record<string, number[]> = { defaults: [], "same ride": [], "other rides": [], "no grade": [] };
const add = (key: string, e: ModelError | undefined) => {
  if (e && Number.isFinite(e.distanceError)) summary[key]?.push(Math.abs(e.distanceError));
};

console.log(`${rides.length} rides${synthetic ? " (synthetic, hidden game physics, draft in groups)" : ""}\n`);
for (const ride of rides) {
  const half = Math.floor(ride.points.length / 2);
  const defaults = evaluateModel(ride.points, base);
  const own = fitResistance(ride.points.slice(0, half), base);
  const sameRide = own && evaluateModel(ride.points.slice(half), { ...base, cda: own.cda, crr: own.crr });
  const others = fitResistance(rides.filter((r) => r !== ride).flatMap((r) => r.points), base);
  const otherRides = others && evaluateModel(ride.points, { ...base, cda: others.cda, crr: others.crr });
  const noGrade = evaluateModel(ride.points.map((p) => ({ ...p, gradePercent: 0 })), base);
  add("defaults", defaults);
  add("same ride", sameRide);
  add("other rides", otherRides);
  add("no grade", noGrade);
  console.log(`${ride.name} (${Math.round(ride.points.length / 60)} min)`);
  console.log(`  defaults     ${fmt(defaults)}`);
  console.log(`  same ride    ${fmt(sameRide)}`);
  console.log(`  other rides  ${fmt(otherRides)}`);
  console.log(`  no grade     ${fmt(noGrade)}`);
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.floor((s.length - 1) / 2)] as number) : NaN;
};
console.log("\nMedian absolute distance error:");
for (const [key, xs] of Object.entries(summary)) console.log(`  ${key.padEnd(12)} ${(median(xs) * 100).toFixed(1)} %  (${xs.length} rides)`);
