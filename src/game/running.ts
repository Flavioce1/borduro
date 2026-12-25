/** Which indoor cycling app is running, from the names of the running programs. No permission is needed for it. */

export type GameApp = "zwift" | "rouvy" | "mywhoosh";

export const GAME_NAMES: Record<GameApp, string> = { zwift: "Zwift", rouvy: "Rouvy", mywhoosh: "MyWhoosh" };

/** Checks a game read from disk. */
export const isGameApp = (value: unknown): value is GameApp => typeof value === "string" && Object.hasOwn(GAME_NAMES, value);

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
/** On macOS, the app a program is the main one of: its program may bear another name than the app. */
const appName = (path: string) => /([^/]+)\.app\/Contents\/MacOS\/[^/]+$/.exec(path.trim())?.[1] ?? "";

const isGame = (path: string, game: GameApp) =>
  !HELPER.test(programName(path)) && !HELPER.test(appName(path)) && (PROGRAM[game].test(programName(path)) || PROGRAM[game].test(appName(path)));

/** The running program of a game: its path on macOS and Linux, its name on Windows. */
export const gameProgram = (programs: readonly string[], game: GameApp): string | undefined =>
  programs.find((path) => isGame(path, game));

/** Every game running. */
export const runningGames = (programs: readonly string[]): GameApp[] =>
  (Object.keys(PROGRAM) as GameApp[]).filter((game) => gameProgram(programs, game) !== undefined);

export interface GameChoice {
  /** The game followed so far. */
  current?: GameApp;
  /** The games already running the last time: one that is not among them was just opened. */
  before?: readonly GameApp[];
  /** The rider of this game is moving, as far as Borduro can tell. */
  moving?: (game: GameApp) => boolean;
  /** Zwift has a ride open, moving or not. */
  zwiftOpen?: boolean;
}

/**
 * The game to follow. Riders often leave one open in its menu and start another: the one whose rider moves comes
 * first, then the one just opened, then the one followed so far.
 */
export function chooseGame(running: readonly GameApp[], { current, before = [], moving = () => false, zwiftOpen = false }: GameChoice = {}): GameApp | undefined {
  const followed = current && running.includes(current) ? current : undefined;
  if (followed && moving(followed)) return followed;
  const active = running.find(moving);
  if (active) return active;
  if (followed) return running.find((game) => game !== followed && !before.includes(game)) ?? followed;
  // Zwift tells by itself when a ride starts, the others only once their screen is read: without a ride, it comes last.
  return (zwiftOpen ? undefined : running.find((game) => game !== "zwift")) ?? running[0];
}

/** The game's own windows among the titles on screen, the likeliest first. A web page about the game has a longer title. */
export function gameWindows<T extends { name: string }>(windows: readonly T[], game: "rouvy" | "mywhoosh"): T[] {
  const title = { rouvy: /^rouvy(\s+(app|v?[\d.]+))?$/i, mywhoosh: /^my\s?whoosh(\s*(hd|game|v?[\d.]+|\(.*\)))*$/i }[game];
  return windows.filter((w) => title.test(w.name.trim())).sort((a, b) => a.name.length - b.name.length);
}
