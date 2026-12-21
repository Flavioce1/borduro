/** Subset of Electron's powerSaveBlocker API needed to keep the app awake during a race. */
export interface PowerSaveBlockerApi {
  start(type: "prevent-app-suspension"): number;
  stop(id: number): unknown;
  isStarted(id: number): boolean;
}

export interface RacePowerBlocker {
  /** Prevents app suspension; calling twice while active does not leak a second blocker. */
  start(): void;
  /** Stops the active blocker, if one is still running. */
  stop(): void;
}

/** Tracks a single prevent-app-suspension blocker for race mode. */
export function createRacePowerBlocker(blocker: PowerSaveBlockerApi): RacePowerBlocker {
  let id: number | undefined;
  return {
    start() {
      if (id !== undefined && blocker.isStarted(id)) return;
      id = blocker.start("prevent-app-suspension");
    },
    stop() {
      if (id === undefined) return;
      const current = id;
      id = undefined;
      if (blocker.isStarted(current)) blocker.stop(current);
    },
  };
}
