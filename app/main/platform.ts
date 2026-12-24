import fs from "node:fs";
import path from "node:path";
import type { MenuItemConstructorOptions } from "electron";
import { zwiftLogPath } from "./zwiftLog";

/** The folders where Zwift keeps its rides on this computer. */
export interface ZwiftFolders {
  /** The Activities folder the game writes in now. */
  live: string;
  /** Others that still hold earlier rides: the game does not move them when it changes folder. */
  earlier: readonly string[];
}

/** When the game last wrote its log next to these rides; 0 when there is none. */
function lastLogMs(activitiesDir: string): number {
  try {
    return fs.statSync(zwiftLogPath(activitiesDir)).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * Zwift's folders. On Windows, the game has kept them in %LOCALAPPDATA%\Zwift since February 2026, and before that in
 * Documents, sometimes redirected to OneDrive. The change reached riders little by little and left their rides behind,
 * so several can exist: the one whose log was written last is the one in use.
 */
export function zwiftFolders(
  documentsDir: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): ZwiftFolders {
  const documents = path.join(documentsDir, "Zwift", "Activities");
  if (platform !== "win32") return { live: documents, earlier: [] };
  const local = env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "Zwift", "Activities") : undefined;
  const oneDrive = ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]
    .map((key) => env[key])
    .filter((root): root is string => Boolean(root))
    .map((root) => path.join(root, "Documents", "Zwift", "Activities"));
  const candidates = new Map<string, { dir: string; logMs: number }>();
  for (const dir of [local, documents, ...oneDrive]) {
    // Documents redirected to OneDrive gives the same folder twice; Windows ignores case in a path.
    if (dir && !candidates.has(dir.toLowerCase())) candidates.set(dir.toLowerCase(), { dir, logMs: lastLogMs(dir) });
  }
  const known = [...candidates.values()].filter(({ dir, logMs }) => logMs > 0 || fs.existsSync(dir));
  // Sorting keeps the order above between folders without a log.
  const live = known.sort((a, b) => b.logMs - a.logMs)[0]?.dir ?? local ?? documents;
  return { live, earlier: known.map(({ dir }) => dir).filter((dir) => dir !== live && fs.existsSync(dir)) };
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
