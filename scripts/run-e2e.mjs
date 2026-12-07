import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Runs the Electron E2E check the same way on macOS, Windows and Linux. */
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const isWin = process.platform === "win32";
const electronBin = path.resolve("node_modules", ".bin", isWin ? "electron.cmd" : "electron");
const electron = (script, extraEnv = {}) =>
  spawnSync(electronBin, [script], { stdio: "inherit", env: { ...env, ...extraEnv }, shell: isWin });

const main = electron("scripts/e2e-check.cjs");
if (main.status !== 0) process.exit(main.status ?? 1);

// A race that survives the app being killed: the same data folder across three launches (see e2e-resume.cjs).
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "coach-e2e-resume-"));
try {
  const crash = electron("scripts/e2e-resume.cjs", { E2E_RESUME_PHASE: "crash", E2E_USER_DATA: userData });
  // The crash phase ends by killing itself once the race is saved (it leaves a marker first); any other end is a failure.
  const killed = fs.existsSync(path.join(userData, "e2e-killed")) && crash.status !== 0;
  if (!killed) {
    console.error(`E2E resume: the crash phase ended without the kill (status ${crash.status}, signal ${crash.signal}).`);
    process.exit(1);
  }
  for (const phase of ["resume", "interrupted"]) {
    const run = electron("scripts/e2e-resume.cjs", { E2E_RESUME_PHASE: phase, E2E_USER_DATA: userData });
    if (run.status !== 0) process.exit(run.status ?? 1);
  }
} finally {
  fs.rmSync(userData, { recursive: true, force: true });
}
