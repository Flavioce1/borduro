import fs from "node:fs/promises";
import path from "node:path";
import { removeUnfinishedWrites } from "./raceJournal";

/**
 * Everything Borduro keeps about the rider, by name in its data folder. The voice and speech models stay: they hold
 * nothing personal and are long to download. The rest of the folder is Chromium's own.
 */
export const RIDER_DATA = [
  "settings.json",
  "settings.json.damaged", // settings the app could not read, kept aside (see BackgroundWriter): keys can be in them
  "strava.json",
  "race-in-progress.json",
  "courses",
  "imported-fits",
  "fit-cache.json",
  "course-index.json",
  "logs",
  // Pictures left by earlier versions.
  "screen-tests",
  "app-icons",
  "screen-reader", // the text recognition model folder left by earlier versions
] as const;

const REQUEST = "erase-requested";

/**
 * Asks for the rider's data to be erased at the next launch. Nothing is erased while the app runs: a sync, a profile
 * or a late save could write a file again just after.
 */
export async function requestErase(userDataDir: string): Promise<void> {
  await fs.writeFile(path.join(userDataDir, REQUEST), "");
}

/**
 * Erases the rider's data when the last session asked for it; to call before anything is read. A link is removed, never
 * followed. The request goes last, so an erasure cut short starts again; it goes even after a failure, or the next
 * launch would erase what the rider has saved since. Returns the files that could not be erased, or undefined when
 * nothing was asked.
 */
export async function eraseIfRequested(userDataDir: string, legacyDir?: string): Promise<string[] | undefined> {
  const request = path.join(userDataDir, REQUEST);
  if (!(await fs.access(request).then(() => true, () => false))) return undefined;
  const left: string[] = [];
  for (const dir of legacyDir ? [userDataDir, legacyDir] : [userDataDir]) {
    // Parts of settings never finished can hold keys too.
    await removeUnfinishedWrites([dir]);
    for (const name of RIDER_DATA) {
      const target = path.join(dir, name);
      try {
        await fs.rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      } catch (error) {
        console.error(`Could not erase ${name}:`, error);
        left.push(target);
      }
    }
  }
  await fs.rm(request, { force: true });
  return left;
}
