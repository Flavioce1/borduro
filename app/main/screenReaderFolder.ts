import fs from "node:fs/promises";
import path from "node:path";

/**
 * Removes the text recognition model that earlier versions downloaded to read the game's screen: nothing uses it any
 * more. Never rejects: a folder that cannot be removed is tried again at the next launch.
 */
export async function removeScreenReaderFolder(userDataDir: string): Promise<void> {
  try {
    await fs.rm(path.join(userDataDir, "screen-reader"), { recursive: true, force: true });
  } catch (error) {
    console.error("Could not remove the screen-reader folder:", error);
  }
}
