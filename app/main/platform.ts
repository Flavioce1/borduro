import fs from "node:fs";
import path from "node:path";
import type { MenuItemConstructorOptions } from "electron";

/**
 * Cross-platform helpers (macOS & Windows):
 * Zwift paths, floating window level and Spaces handling.
 */
export function defaultActivitiesDir(
  documentsDir: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const documents = path.join(documentsDir, "Zwift", "Activities");
  if (platform !== "win32") return documents;
  // Since February 2026, Zwift on Windows keeps its Activities and Logs folders in %LOCALAPPDATA%\Zwift;
  // older installs still use Documents, sometimes redirected to OneDrive.
  const local = env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "Zwift", "Activities") : undefined;
  const oneDrive = ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]
    .map((key) => env[key])
    .filter((root): root is string => Boolean(root))
    .map((root) => path.join(root, "Documents", "Zwift", "Activities"));
  const candidates = [local, documents, ...oneDrive].filter((dir): dir is string => dir !== undefined);
  return candidates.find((dir) => fs.existsSync(dir)) ?? local ?? documents;
}

/** Recommended always-on-top level for each OS, to stay in front of Zwift. */
export function alwaysOnTopLevel(): "floating" | "screen-saver" {
  return process.platform === "darwin" ? "floating" : "screen-saver";
}

/**
 * On Windows and Linux, Electron's own menu (in English, in a bar above the page) also holds keys that would end a race:
 * Ctrl+R loads the page again, Ctrl+W closes the app, Ctrl+Shift+I opens the developer tools. Only the zoom keys
 * are kept, without a bar; copy and paste need no menu there. macOS keeps its menu, which its own keys go through.
 */
export function hiddenMenu(platform: NodeJS.Platform = process.platform): MenuItemConstructorOptions[] | undefined {
  if (platform === "darwin") return undefined;
  return [{ label: "Zoom", submenu: [{ role: "zoomIn" }, { role: "zoomOut" }, { role: "resetZoom" }] }];
}
