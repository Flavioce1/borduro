import type { CourseProfile } from "../race/course";
import type { GameProgress } from "../race/gameProgress";
import { LiveDistance } from "../race/liveDistance";
import type { PositionPoint } from "../race/zwiftOdometer";
import type { GameAdapter, GameCapabilities, GameLiveState } from "./adapter";

/**
 * Zwift, read from the files it writes on the rider's computer (no network, no packet capture):
 * - the dated activity file, rewritten every ~40 s, and inProgressActivity.fit (every ~10 min): exact distance;
 * - Logs/Log.txt: rider positions every ~8 s (live distance between two file writes) and the route length.
 * Sauce for Zwift, when the rider runs it, adds riders nearby and the event's remaining distance.
 */
export const ZWIFT_CAPABILITIES: GameCapabilities = {
  progress: [
    { quality: "exact", typicalLagS: 8, via: "activity file every ~40 s + Log.txt positions every ~8 s" },
    { quality: "estimated", via: "recent speed, when the game stops logging positions (up to 15 min)" },
  ],
  // Zwift writes no live grade. The trainer may report the grade Zwift sends it: see the sensors-only layer.
  grade: [],
  // Log.txt names the route; the rider's earlier rides on it give its altitude (src/race/course.ts).
  courseProfile: [
    { quality: "estimated", via: "the rider's earlier rides on the same route (activity files + Log.txt route)", untested: true },
  ],
  event: [
    { quality: "exact", typicalLagS: 1, via: "Sauce for Zwift (event distance)", optional: true },
    { quality: "estimated", via: "route length and lead-in from Log.txt" },
  ],
  ridersNearby: [{ quality: "exact", typicalLagS: 1, via: "Sauce for Zwift, in memory only", optional: true }],
  rideHistory: [{ quality: "exact", via: "FIT files in Zwift/Activities, after the ride" }],
};

/** Zwift writes its log every few seconds while it runs: a state read in an older one is no longer current. */
export const ZWIFT_LOG_FRESH_MS = 30_000;

/** What the file watcher reports (GameProgressMessage in the app satisfies it). */
export interface ZwiftFileMessage {
  progress: GameProgress | undefined;
  writeIntervalS: number | undefined;
}

/**
 * The live Zwift distance: the activity file anchors it, the log positions move it between two writes
 * (see LiveDistance). Turns each file message into the message the race screen receives.
 */
export class ZwiftAdapter<M extends ZwiftFileMessage = ZwiftFileMessage> implements GameAdapter {
  readonly id = "zwift" as const;
  readonly capabilities = ZWIFT_CAPABILITIES;
  private distance = new LiveDistance();
  private lastFit: M | undefined;
  /** Start of the last ride the game saved: it is over. */
  private savedRideMs = -Infinity;
  /** Start of the last ride the game was closed or crashed on. */
  private cutRideMs: number | undefined;
  private closed = false;
  private profile: CourseProfile | undefined;

  /** The profile of the route ridden, built from the rider's earlier rides on it (see app/main/course.ts). */
  setCourse(profile: CourseProfile | undefined): void {
    this.profile = profile;
  }

  course(): CourseProfile | undefined {
    return this.profile;
  }

  /**
   * A new read of the activity file. Returns the message to send: the live estimate when there is one, or undefined
   * for the file of an earlier ride (the recovery copy can stay on disk after its ride).
   */
  onFile(m: M, nowMs: number): M | undefined {
    const startMs = m.progress?.rideStartMs;
    const currentMs = this.lastFit?.progress?.rideStartMs;
    if (startMs !== undefined && (startMs <= this.savedRideMs || (currentMs !== undefined && startMs < currentMs))) return undefined;
    if (m.progress?.saved) {
      // The ride is over: its distance must not keep moving at the recent speed, nor pass for the next ride's.
      this.savedRideMs = startMs ?? this.savedRideMs;
      this.lastFit = undefined;
      this.distance = new LiveDistance();
      return this.isCut(startMs) ? { ...m, progress: { ...m.progress, cut: true } } : m;
    }
    // A new Zwift ride starts from scratch.
    if (startMs !== undefined && startMs !== currentMs) this.distance = new LiveDistance();
    this.lastFit = m;
    if (m.progress) this.distance.onFit(m.progress);
    // Back in the menu, the last write of the file is where the ride ended.
    const left = startMs !== undefined && startMs === currentMs;
    const update = this.closed ? { ...m, ...(m.progress && { progress: { ...m.progress, speedKmh: 0, ...(left && { saved: true, ...(this.isCut(startMs) && { cut: true }) }) } }) } : (this.withEstimate(m, nowMs) ?? m);
    if (update.progress && m.progress?.fileRecords) update.progress.fileRecords = m.progress.fileRecords;
    return update;
  }

  /** Rider positions read from Log.txt (the whole log each time; older points are ignored). */
  onPositions(points: readonly PositionPoint[]): void {
    for (const p of points) this.distance.onPosition(p);
  }

  /**
   * Whether the rider is back in the game's menu. A ride left without being saved writes nothing more: without this,
   * its distance would go on at the recent speed. Returns the message that stops it, once: that ride is as over as a
   * saved one, and says nothing of a race started from the menu. `opened`: that menu is the one of a game just opened,
   * which was closed or crashed in the middle of the ride.
   */
  onRideClosed(closed: boolean, nowMs: number, opened = false): M | undefined {
    if (closed === this.closed) return undefined;
    const last = closed ? this.endedAt(opened, nowMs) : undefined;
    this.closed = closed;
    if (!closed) {
      // The next ride writes its own file: until then, its positions must not move the distance of the one left.
      this.lastFit = undefined;
      this.distance = new LiveDistance();
    }
    return last;
  }

  /**
   * Zwift was closed, or crashed: nothing it writes says so. The ride ends where it was last written, once, and starts
   * again with the next write of a ride file. One the rider ended before is not cut short.
   */
  onGameClosed(): M | undefined {
    const last = this.closed ? undefined : this.endedAt(true);
    this.lastFit = undefined;
    return last;
  }

  /** The end of the ride under way. Silent for a while (the game crashed), it ended where the game last wrote it. */
  private endedAt(cut: boolean, nowMs?: number): M | undefined {
    const last = this.lastFit;
    const now = last && nowMs !== undefined ? this.distance.estimate(nowMs) : undefined;
    const end = last && (now && !now.estimated ? now : this.distance.lastWritten());
    if (last && cut) this.cutRideMs = last.progress?.rideStartMs;
    return last && end && { ...last, writeIntervalS: undefined, progress: { ...end, speedKmh: 0, saved: true, ...(cut && { cut: true }) } };
  }

  /** The rider did not end that ride, even if the game saves it once opened again. */
  private isCut = (rideStartMs: number | undefined): boolean => rideStartMs !== undefined && rideStartMs === this.cutRideMs;

  /** Message to send every second between two file writes, or undefined when nothing is recent enough. */
  tick(nowMs: number): M | undefined {
    if (this.closed) return undefined;
    return this.lastFit && this.withEstimate({ ...this.lastFit, writeIntervalS: undefined }, nowMs);
  }

  live(nowMs: number): GameLiveState {
    const p = this.distance.estimate(nowMs);
    if (!p) return {};
    return {
      progress: {
        value: { distanceM: p.distanceM, speedKmh: p.speedKmh },
        quality: p.estimated ? "estimated" : "exact",
        atMs: p.lastSampleMs,
      },
    };
  }

  private withEstimate(m: M, nowMs: number): M | undefined {
    const estimate = this.distance.estimate(nowMs);
    return estimate ? { ...m, progress: estimate } : undefined;
  }
}
