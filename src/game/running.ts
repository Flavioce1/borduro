/** Whether a supported game is running, from the names of the running programs. No permission is needed for it. */

export type GameApp = "zwift";

/** The launcher stays open without a ride: only the game itself counts (ZwiftApp.exe, ZwiftAppSilicon, ZwiftAppMetal). */
const ZWIFT = /^zwiftapp/i;
/** Helpers of an app, still there when its window is not. */
const HELPER = /helper|crash|update|launcher|install|setup|uninst/i;

/** The program's own name: the last part of a macOS or Windows path. */
const programName = (path: string) => path.trim().split(/[\\/]/).at(-1) ?? "";

export function runningGame(programs: readonly string[]): GameApp | undefined {
  const names = programs.map(programName);
  return names.some((name) => ZWIFT.test(name) && !HELPER.test(name)) ? "zwift" : undefined;
}
