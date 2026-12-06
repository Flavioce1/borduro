import { ZwiftAdapter } from "../../src/game/zwift";
import type { GameProgressMessage, ZwiftRouteInfo } from "../shared/api";
import { watchActivitiesDir, watchGameFile } from "./gameFile";
import { watchZwiftLog } from "./zwiftLog";

export interface ZwiftWatchEvents {
  /** Live distance and speed: on each file write, then every second from the live estimate. */
  onProgress(message: GameProgressMessage): void;
  /** Route detected in Log.txt (undefined when the log cannot be read). */
  onRoute(route: ZwiftRouteInfo | undefined): void;
  /** A finished ride was saved: the power profile needs refreshing. */
  onNewRide(): void;
}

/**
 * Watches everything Zwift writes in its folder, read-only, and feeds the Zwift adapter.
 * The FIT file gives the exact distance every ~40 s; the log gives the position every ~8 s.
 * In between, the live estimate is sent every second so the race screen never waits for a write.
 */
export function watchZwift(activitiesDir: string, events: ZwiftWatchEvents): () => void {
  const zwift = new ZwiftAdapter<GameProgressMessage>();
  const stopFile = watchGameFile(activitiesDir, (m) => events.onProgress(zwift.onFile(m, Date.now())));
  const timer = setInterval(() => {
    const m = zwift.tick(Date.now());
    if (m) events.onProgress(m);
  }, 1000);
  const stopActivities = watchActivitiesDir(activitiesDir, events.onNewRide);
  const stopLog = watchZwiftLog(activitiesDir, events.onRoute, (positions) => zwift.onPositions(positions));
  return () => {
    clearInterval(timer);
    stopFile();
    stopActivities();
    stopLog();
  };
}
