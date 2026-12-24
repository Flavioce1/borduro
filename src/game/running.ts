/** Which indoor cycling app is running, from the names of the running programs. No permission is needed for it. */

export type GameApp = "zwift" | "rouvy" | "mywhoosh";

export const GAME_NAMES: Record<GameApp, string> = { zwift: "Zwift", rouvy: "Rouvy", mywhoosh: "MyWhoosh" };

const PROGRAM: Record<GameApp, RegExp> = {
  // The launcher stays open without a ride: only the game itself counts (ZwiftApp.exe, ZwiftAppSilicon, ZwiftAppMetal).
  zwift: /^zwiftapp/i,
  rouvy: /^rouvy/i,
  mywhoosh: /^(my)?whoosh/i,
};
/** Helpers of an app, still there when its window is not. */
const HELPER = /helper|crash|update|launcher|install|setup|uninst/i;

/** The program's own name: the last part of a macOS or Windows path. */
const programName = (path: string) => path.trim().split(/[\\/]/).at(-1) ?? "";

/** The running program of a game: its path on macOS and Linux, its name on Windows. */
export const gameProgram = (programs: readonly string[], game: GameApp): string | undefined =>
  programs.find((path) => !HELPER.test(programName(path)) && PROGRAM[game].test(programName(path)));

/** The game running, `current` first when it still is (two can be open while the rider changes from one to the other). */
export function runningGame(programs: readonly string[], current?: GameApp): GameApp | undefined {
  const names = programs.map(programName).filter((name) => !HELPER.test(name));
  const running = (Object.keys(PROGRAM) as GameApp[]).filter((game) => names.some((name) => PROGRAM[game].test(name)));
  return current && running.includes(current) ? current : running[0];
}

/** The game's own window among the titles on screen. A web page about the game has a longer title. */
export function gameWindow<T extends { name: string }>(windows: readonly T[], game: "rouvy" | "mywhoosh"): T | undefined {
  const title = { rouvy: /^rouvy(\s+(app|v?[\d.]+))?$/i, mywhoosh: /^my\s?whoosh(\s*(hd|game|v?[\d.]+|\(.*\)))*$/i }[game];
  return windows.filter((w) => title.test(w.name.trim())).sort((a, b) => a.name.length - b.name.length)[0];
}
