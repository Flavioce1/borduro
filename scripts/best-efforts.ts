import fs from "node:fs";
import path from "node:path";
import { parseFit } from "../src/history/fit";
import { mergeCurves, powerCurve, toPerSecondPower } from "../src/engine/powerCurve";
import type { PowerCurvePoint } from "../src/engine/powerCurve";

const dir = process.argv[2];
if (!dir) {
  console.error("Usage : tsx scripts/best-efforts.ts <dossier Activities>");
  process.exit(1);
}

const files = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith(".fit") && f !== "inProgressActivity.fit")
  .sort();

const label = (s: number) => (s < 60 ? `${s} s` : `${s / 60} min`);
const curves: PowerCurvePoint[][] = [];

for (const file of files) {
  const samples = await parseFit(fs.readFileSync(path.join(dir, file)));
  const perSecond = toPerSecondPower(samples);
  const curve = powerCurve(perSecond);
  curves.push(curve);
  const cells = [5, 60, 300, 1200].map((w) => {
    const p = curve.find((c) => c.windowS === w);
    return `${label(w)}: ${p ? Math.round(p.watts) : "-"} W`;
  });
  console.log(`${file}  duree ${Math.round(perSecond.length / 60)} min  |  ${cells.join("  ")}`);
}

console.log("\nMeilleurs efforts toutes sorties confondues :");
for (const p of mergeCurves(curves)) console.log(`  ${label(p.windowS)} : ${Math.round(p.watts)} W`);
