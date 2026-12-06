import fs from "node:fs";
import path from "node:path";

/** Borduro's own data in the user data folder (the rest is Chromium cache, rebuilt on demand). */
const APP_DATA = ["settings.json", "fit-cache.json", "courses", "imported-fits", "models"] as const;

/**
 * The project used to be called "coach-course", and Electron names the user data folder after the
 * package. Electron creates the new folder before any app code runs, so the folder itself always
 * exists: each piece of app data is moved over on its own, only when the new folder lacks it.
 * Best effort: anything that cannot be moved stays where it was and the app starts without it.
 */
export function migrateLegacyUserData(legacyDir: string, userDataDir: string): string[] {
  if (path.resolve(legacyDir) === path.resolve(userDataDir) || !fs.existsSync(legacyDir)) return [];
  const moved: string[] = [];
  for (const name of APP_DATA) {
    const from = path.join(legacyDir, name);
    const to = path.join(userDataDir, name);
    try {
      if (!fs.existsSync(from) || fs.existsSync(to)) continue;
      fs.mkdirSync(userDataDir, { recursive: true });
      fs.renameSync(from, to);
      moved.push(name);
    } catch {
      // Keep going: the other items can still be moved.
    }
  }
  return moved;
}
