/**
 * Sensor drop-outs after a ride: reads the sensor log Borduro writes (Settings → Sensor diagnostics → Show log
 * file) and prints, per sensor, each drop-out with its likely cause, the reconnection times and a verdict.
 *
 *   npx tsx scripts/sensor-log-report.ts <sensors-YYYY-MM-DD.jsonl | logs folder> [more files…]
 *
 * A folder reads every sensors-*.jsonl in it, oldest first. How to read the output: docs/FIELD-TESTS.md.
 */
import fs from "node:fs";
import path from "node:path";
import { analyseLog, formatReport, parseLog } from "../src/sensors/sensorLogReport";

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("Usage: npx tsx scripts/sensor-log-report.ts <sensors-YYYY-MM-DD.jsonl | logs folder> [more files…]");
  process.exit(1);
}

const files = args.flatMap((arg) =>
  fs.statSync(arg).isDirectory()
    ? fs.readdirSync(arg).filter((name) => /^sensors-.*\.jsonl$/.test(name)).sort().map((name) => path.join(arg, name))
    : [arg],
);
if (files.length === 0) {
  console.error("No sensors-*.jsonl file found.");
  process.exit(1);
}

const text = files.map((file) => fs.readFileSync(file, "utf8")).join("\n");
console.log(formatReport(analyseLog(parseLog(text)), files.map((file) => path.basename(file)).join(", ")));
