/**
 * Replays a finished Zwift ride second by second and measures how well the live estimate
 * (game ride file + Log.txt positions every ~8 s) tracks what Zwift displayed.
 * Ground truth: the 1 Hz distance and speed of the final FIT file.
 *
 * The game writes its dated ride file every ~38 s and inProgressActivity.fit every ~600 s:
 * both are simulated from the final file.
 *
 * Usage: npx tsx scripts/live-distance-benchmark.ts <ride.fit> <Log.txt>
 */
import fs from "node:fs";
import { parseFitDetailed } from "../src/history/fit";
import { progressFromSamples } from "../src/race/gameProgress";
import { parseLogPositions, type PositionPoint } from "../src/race/zwiftOdometer";
import { LiveDistance } from "../src/race/liveDistance";
import type { Sample } from "../src/types";

const [fitPath, logPath] = process.argv.slice(2);
if (!fitPath || !logPath) {
  console.error("Usage: npx tsx scripts/live-distance-benchmark.ts <ride.fit> <Log.txt>");
  process.exit(1);
}

const { startMs, samples } = await parseFitDetailed(fs.readFileSync(fitPath));
if (startMs === undefined) throw new Error("FIT file without timestamps.");
const truth = samples.filter((s): s is Sample & { distanceM: number } => typeof s.distanceM === "number");
const log = fs.readFileSync(logPath, "utf8");
const endMs = startMs + (truth.at(-1)?.t ?? 0) * 1000;
const inRide = (points: PositionPoint[]) => points.filter((p) => p.atMs >= startMs && p.atMs <= endMs);
const positions = inRide(parseLogPositions(log, fs.statSync(logPath).mtimeMs));
// The first parser expected a single space after each comma and skipped space-padded coordinates.
const singleSpaceLines = log.split("\n").filter((line) => /FPS [\d.]+, -?\d+, -?\d+, -?\d+/.test(line)).join("\n");
const legacyPositions = inRide(parseLogPositions(singleSpaceLines, fs.statSync(logPath).mtimeMs));

interface Variant {
  name: string;
  options: ConstructorParameters<typeof LiveDistance>[0];
  positions: PositionPoint[];
  writeIntervalS: number;
}
const variants: Variant[] = [
  {
    name: "before: in-progress file (600 s), single-space parser, 30 s chord, blank after 90 s",
    options: { legacy: true },
    positions: legacyPositions,
    writeIntervalS: 600,
  },
  { name: "padded coordinates parsed, same estimator", options: { legacy: true }, positions, writeIntervalS: 600 },
  { name: "+ bend correction, 16 s speed, dead reckoning", options: {}, positions, writeIntervalS: 600 },
  { name: "after: + dated ride file (38 s)", options: {}, positions, writeIntervalS: 38 },
];

const pct = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? NaN;
};

for (const { name, options, positions, writeIntervalS } of variants) {
  const distErr: number[] = [];
  const speedErr: number[] = [];
  let blank = 0;
  let total = 0;
  let posIndex = 0;
  let lastWriteS = -1;
  const live = new LiveDistance(options);
  for (const s of truth) {
    // Zwift writes the file every `writeIntervalS` seconds, containing everything up to that moment.
    const writeS = Math.floor(s.t / writeIntervalS) * writeIntervalS;
    if (writeS > 0 && writeS !== lastWriteS) {
      lastWriteS = writeS;
      const fit = progressFromSamples(startMs, truth.filter((x) => x.t <= writeS));
      if (fit) live.onFit(fit);
    }
    const nowMs = startMs + s.t * 1000;
    while (positions[posIndex] && (positions[posIndex]?.atMs ?? Infinity) <= nowMs) {
      live.onPosition(positions[posIndex]!);
      posIndex++;
    }
    if (lastWriteS < 0) continue; // nothing to anchor on before the first write
    total++;
    const est = live.estimate(nowMs);
    if (!est) {
      blank++;
      continue;
    }
    distErr.push(Math.abs(est.distanceM - s.distanceM));
    if (typeof s.speedKmh === "number") speedErr.push(Math.abs(est.speedKmh - s.speedKmh));
  }
  console.log(`\n${name}`);
  console.log(`  seconds evaluated: ${total}, blank: ${blank} (${((100 * blank) / total).toFixed(1)}%)`);
  console.log(
    `  distance error (m): median ${pct(distErr, 50).toFixed(0)}, p95 ${pct(distErr, 95).toFixed(0)}, max ${Math.max(...distErr).toFixed(0)}`,
  );
  console.log(
    `  speed error (km/h): median ${pct(speedErr, 50).toFixed(1)}, p95 ${pct(speedErr, 95).toFixed(1)}`,
  );
}
