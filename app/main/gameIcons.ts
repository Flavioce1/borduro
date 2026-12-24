import fsp from "node:fs/promises";
import path from "node:path";
import { GAME_NAMES, gameProgram, type GameApp } from "../../src/game/running";
import type { GameIconUrls } from "../shared/screen";

/**
 * The icon of each game, taken from the app installed on this computer: Borduro ships no logo of Rouvy or MyWhoosh,
 * which belong to their owners. An icon seen once is kept, so it still shows when the game is closed.
 */

export interface GameIconsDeps {
  /** Folder where the icons are kept. */
  dir: string;
  platform: NodeJS.Platform;
  /** Folders of installed apps, searched on macOS for a game that has not run yet. */
  appDirs: readonly string[];
  /** The system's own icon of a file, as a PNG. */
  iconOf: (file: string) => Promise<Buffer | undefined>;
  /** Full path of a running Windows program. */
  pathOf: (name: string) => Promise<string | undefined>;
  onChange: (icons: GameIconUrls) => void;
}

// Zwift has its mark in the interface already.
const GAMES = ["rouvy", "mywhoosh"] as const;

/** On macOS the icon belongs to the app, not to the program inside it. */
const appOf = (program: string) => /^(.*?\.app)\//.exec(program)?.[1] ?? program;

export class GameIcons {
  private readonly icons: GameIconUrls = {};
  /** Programs already looked at: one that gives no icon is not asked again. */
  private readonly tried = new Set<string>();

  constructor(private readonly deps: GameIconsDeps) {}

  get urls(): GameIconUrls {
    return { ...this.icons };
  }

  /** Icons kept from before, then those of the apps found on this Mac. */
  async load(): Promise<void> {
    for (const game of GAMES) {
      const kept = await fsp.readFile(this.file(game)).catch(() => undefined);
      if (kept?.length) this.set(game, kept);
    }
    if (this.deps.platform !== "darwin") return;
    for (const dir of this.deps.appDirs) {
      const apps = (await fsp.readdir(dir).catch(() => [] as string[])).filter((name) => name.endsWith(".app"));
      for (const game of GAMES) {
        const app = apps.find((name) => name.toLowerCase() === `${GAME_NAMES[game].toLowerCase()}.app`);
        if (app && !this.icons[game]) await this.take(game, path.join(dir, app));
      }
    }
  }

  /** Takes the icon of the games among the running programs. */
  async see(programs: readonly string[]): Promise<void> {
    for (const game of GAMES) {
      const program = this.icons[game] ? undefined : gameProgram(programs, game);
      if (!program || this.tried.has(program)) continue;
      this.tried.add(program);
      const file = this.deps.platform === "win32" ? await this.deps.pathOf(program) : appOf(program);
      if (file) await this.take(game, file);
    }
  }

  private file(game: GameApp): string {
    return path.join(this.deps.dir, `${game}.png`);
  }

  private async take(game: GameApp, from: string): Promise<void> {
    const png = await this.deps.iconOf(from).catch(() => undefined);
    if (!png?.length) return;
    this.set(game, png);
    await fsp.mkdir(this.deps.dir, { recursive: true }).then(() => fsp.writeFile(this.file(game), png)).catch(() => undefined);
  }

  private set(game: GameApp, png: Buffer): void {
    this.icons[game] = `data:image/png;base64,${png.toString("base64")}`;
    this.deps.onChange(this.urls);
  }
}
