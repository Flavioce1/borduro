import { spawnSync } from "node:child_process";
import path from "node:path";

/**
 * Retakes the README screenshots (docs/images) from the built app, with a made-up rider: one Electron process per
 * set. `npm run screenshots` builds first. Pass set names to retake only some: `node scripts/screenshots/run.mjs relief`.
 * The committed images come from a 2x screen; on a 1x screen the main shots come out 1060 px wide instead of 1600.
 */
const SETS = ["start", "setup", "dark", "share", "relief", "plan"];
/** Only when named: the demo is played in real time (4 minutes up to its climb, 5 for the film, which needs ffmpeg). */
const ON_REQUEST = ["demo", "film"];
const wanted = process.argv.slice(2);
const unknown = wanted.filter((set) => ![...SETS, ...ON_REQUEST].includes(set));
if (unknown.length > 0) {
  console.error(`Unknown set: ${unknown.join(", ")}. Sets: ${[...SETS, ...ON_REQUEST].join(", ")}.`);
  process.exit(2);
}

const isWin = process.platform === "win32";
const electronBin = path.resolve("node_modules", ".bin", isWin ? "electron.cmd" : "electron");
for (const set of wanted.length > 0 ? wanted : SETS) {
  const env = { ...process.env, SHOT_SET: set };
  delete env.ELECTRON_RUN_AS_NODE;
  const res = spawnSync(electronBin, ["scripts/screenshots/capture.cjs"], { stdio: "inherit", env, shell: isWin });
  if (res.status !== 0) {
    console.error(`Screenshot set "${set}" failed.`);
    process.exit(res.status ?? 1);
  }
}
