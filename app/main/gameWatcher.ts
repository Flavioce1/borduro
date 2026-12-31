import { runningGame } from "../../src/game/running";
import type { GameStatus } from "../shared/api";

/** How often the running game is looked for. */
const TICK_MS = 4000;

export interface GameWatcherDeps {
  /** Undefined when the system could not say what runs. */
  programs: () => Promise<string[] | undefined>;
  onStatus: (status: GameStatus) => void;
}

/** Looks for the running game among the programs of this computer, and tells when it opens or closes. */
export class GameWatcher {
  /** Undefined until the system could list the programs. */
  private known: GameStatus | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private looking = false;

  constructor(private readonly deps: GameWatcherDeps) {}

  start(): void {
    this.timer ??= setInterval(() => void this.look(), TICK_MS);
    void this.look();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  status(): GameStatus {
    return this.known ?? {};
  }

  /** Whether Zwift is open, undefined as long as the system could not say. */
  get zwiftRuns(): boolean | undefined {
    return this.known && this.known.game === "zwift";
  }

  private async look(): Promise<void> {
    if (this.looking) return;
    this.looking = true;
    try {
      const programs = await this.deps.programs();
      // The list can fail for a moment: the game known so far stays.
      if (!programs) return;
      const game = runningGame(programs);
      const changed = !this.known || this.known.game !== game;
      this.known = game ? { game } : {};
      if (changed) this.deps.onStatus(this.known);
    } finally {
      this.looking = false;
    }
  }
}
