/** The part of Electron's webContents needed to bring a crashed window back. */
export interface RecoverableContents {
  on(event: "render-process-gone", listener: (event: unknown, details: { reason: string }) => void): unknown;
  isDestroyed(): boolean;
  reload(): void;
}

export interface RecoveryOptions {
  /** The window keeps crashing: it stays as it is, and the rider is told. */
  onGiveUp: () => void;
  now?: () => number;
}

export const MAX_RELOADS = 3;
export const RELOAD_WINDOW_MS = 60_000;

/**
 * Reloads the interface when its process dies (a crash, out of memory, killed by the system): Electron leaves an
 * empty window otherwise, in the middle of a race. The start screen then offers the race saved as it went.
 * After MAX_RELOADS within RELOAD_WINDOW_MS it gives up, rather than loop on a page that cannot run.
 */
export function reloadAfterCrash(contents: RecoverableContents, { onGiveUp, now = Date.now }: RecoveryOptions): void {
  let reloads: number[] = [];
  contents.on("render-process-gone", (_event, { reason }) => {
    if (reason === "clean-exit" || contents.isDestroyed()) return;
    console.error("The window's process is gone:", reason);
    const at = now();
    reloads = reloads.filter((ms) => at - ms < RELOAD_WINDOW_MS);
    if (reloads.length >= MAX_RELOADS) return onGiveUp();
    reloads.push(at);
    // Not from inside the event: the dead process is still being cleaned up.
    setImmediate(() => {
      if (!contents.isDestroyed()) contents.reload();
    });
  });
}
