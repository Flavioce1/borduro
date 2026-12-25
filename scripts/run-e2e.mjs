import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { writeDemoData } = require("./screenshots/demo-data.cjs");

/**
 * Runs the Electron E2E check the same way on macOS, Windows and Linux, on made-up rides: it needs no Zwift folder
 * and never reads the rider's own. Extra arguments go to Electron (`--no-sandbox` on a Linux CI machine).
 */
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

// The program itself: npm's electron.cmd needs a shell on Windows, which breaks when the repository's path has a space.
const electronBin = require("electron");
const electron = (script, extraEnv = {}, ...options) =>
  spawnSync(electronBin, [...process.argv.slice(2), ...options, script], { stdio: "inherit", env: { ...env, ...extraEnv } });

const rides = fs.mkdtempSync(path.join(os.tmpdir(), "coach-e2e-rides-"));
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "coach-e2e-resume-"));
process.on("exit", () => {
  for (const dir of [rides, userData]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
env.E2E_ACTIVITIES_DIR = writeDemoData(rides).activitiesDir;

const netLog = path.join(rides, "net-log.json");
const main = electron("scripts/e2e-check.cjs", {}, `--log-net-log=${netLog}`);
if (main.status !== 0) process.exit(main.status ?? 1);
// The window and the browser under it ask nobody for anything by themselves: the only servers are the test's own.
const contacted = [...fs.readFileSync(netLog, "utf8").matchAll(/"url":"(https?:[^"]+)"/g)].map(([, url]) => url).filter((url) => new URL(url).hostname !== "127.0.0.1");
if (contacted.length > 0) {
  console.error(`E2E: the app contacted ${[...new Set(contacted)].join(", ")}.`);
  process.exit(1);
}

const windowCrash = electron("scripts/e2e-resume.cjs", { E2E_RESUME_PHASE: "window-crash", E2E_USER_DATA: userData });
if (windowCrash.status !== 0) process.exit(windowCrash.status ?? 1);

// A race that survives the app being killed: the same data folder across four launches (see e2e-resume.cjs).
const crash = electron("scripts/e2e-resume.cjs", { E2E_RESUME_PHASE: "crash", E2E_USER_DATA: userData });
// The crash phase ends by killing itself once the race is saved (it leaves a marker first); any other end is a failure.
const killed = fs.existsSync(path.join(userData, "e2e-killed")) && crash.status !== 0;
if (!killed) {
  console.error(`E2E resume: the crash phase ended without the kill (status ${crash.status}, signal ${crash.signal}).`);
  process.exit(1);
}
for (const phase of ["resume", "interrupted", "erase"]) {
  const run = electron("scripts/e2e-resume.cjs", { E2E_RESUME_PHASE: phase, E2E_USER_DATA: userData });
  if (run.status !== 0) process.exit(run.status ?? 1);
}
