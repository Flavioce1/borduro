import fs from "node:fs";
import path from "node:path";

/**
 * Cross-platform helpers (macOS & Windows):
 * Zwift paths, floating window level and Spaces handling.
 */
export function defaultActivitiesDir(documentsDir: string, env: NodeJS.ProcessEnv = process.env): string {
  const primary = path.join(documentsDir, "Zwift", "Activities");
  if (fs.existsSync(primary)) return primary;
  if (process.platform === "win32") {
    for (const key of ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]) {
      const root = env[key];
      if (!root) continue;
      const candidate = path.join(root, "Documents", "Zwift", "Activities");
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return primary;
}

/** Recommended always-on-top level for each OS, to stay in front of Zwift. */
export function alwaysOnTopLevel(): "floating" | "screen-saver" {
  return process.platform === "darwin" ? "floating" : "screen-saver";
}
