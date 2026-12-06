import { spawnSync } from "node:child_process";
import path from "node:path";

/** Lance la verification E2E Electron de facon identique sur macOS, Windows et Linux. */
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const isWin = process.platform === "win32";
const electronBin = path.resolve("node_modules", ".bin", isWin ? "electron.cmd" : "electron");

const res = spawnSync(electronBin, ["scripts/e2e-check.cjs"], {
  stdio: "inherit",
  env,
  shell: isWin,
});

process.exit(res.status ?? 1);
