import fs from "node:fs";
import path from "node:path";

/**
 * Helpers multiplateformes (macOS & Windows) :
 * chemins Zwift, niveau de fenetre flottante et gestion des espaces.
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

/** Niveau always-on-top recommande selon le systeme pour rester devant Zwift. */
export function alwaysOnTopLevel(): "floating" | "screen-saver" {
  return process.platform === "darwin" ? "floating" : "screen-saver";
}
