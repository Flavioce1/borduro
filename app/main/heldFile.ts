/** What Windows answers while another program (the game, an antivirus, the search indexer) keeps a file to itself. */
const HELD_FILE = new Set(["EPERM", "EACCES", "EBUSY"]);

/** Does something with a file, again after each of these waits while another program holds it. */
export async function retryWhileHeld<T>(action: () => Promise<T>, waitsMs: readonly number[]): Promise<T> {
  for (const waitMs of waitsMs) {
    try {
      return await action();
    } catch (error) {
      if (!HELD_FILE.has((error as NodeJS.ErrnoException).code ?? "")) throw error;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
  return action();
}

/** For a file the game writes: its next write, the only other occasion to read it, is 8 to 40 s away. */
export const GAME_FILE_WAITS_MS = [100, 200, 400, 800] as const;
