import type { RaceSession } from "../live/session";
import { usableValue } from "../sensors/liveReadings";

/**
 * A race that survives a crash, a quit or a restart.
 *
 * While the race goes on, its journal and what the engine needs to carry on are saved to a file of their own
 * (app/main/raceInProgress.ts). On the next launch, this module decides whether the race can be resumed, how far
 * there is still to go, and replays the power the game recorded while the app was closed into the W′ balance.
 * Nothing is made up: seconds the game's file does not hold are reported as missing, and the reserve is held over
 * them, as during a sensor dropout.
 */

/** Saved at most this often while nothing happens; a question, an answer or an alert is saved at once. */
export const AUTOSAVE_INTERVAL_MS = 12_000;

/** "tick": the regular save, throttled; "event": an exchange, an alert or a correction, saved at once. */
export type AutosaveReason = "tick" | "event";

export class AutosaveThrottle {
  private lastMs: number | undefined;

  constructor(private readonly intervalMs = AUTOSAVE_INTERVAL_MS) {}

  /** True when a save is due now; the caller then saves. The first call always is, so a race is on disk from its start. */
  due(nowMs: number, reason: AutosaveReason): boolean {
    const sinceMs = this.lastMs === undefined ? undefined : nowMs - this.lastMs;
    // Negative: the computer's clock was set back. Waiting for it to catch up could leave the race unsaved for hours.
    if (reason === "tick" && sinceMs !== undefined && sinceMs >= 0 && sinceMs < this.intervalMs) return false;
    this.lastMs = nowMs;
    return true;
  }
}

/** A race saved this recently can be resumed whatever the game does (sensors only, or the game restarted too). */
export const RESUME_RECENT_S = 10 * 60;
/** The game writes its ride file every ~40 s: one written this recently is still being recorded. */
export const GAME_FILE_FRESH_S = 2 * 60;
/** Even with the game still recording the same ride, a race saved longer ago than this is not offered again. */
export const RESUME_MAX_S = 4 * 3600;

/** The game's ride file being recorded, as found on disk at launch. */
export interface GameFileState {
  /** Start of the ride (first record of the file), when it could be read. */
  startMs?: number;
  mtimeMs: number;
  /** The header says the file is still being recorded (the game has not saved the ride yet). */
  recording: boolean;
}

export interface ResumeEvidence {
  nowMs: number;
  /** When the race in progress was last saved. */
  savedAtMs: number;
  /** The game ride the race was on (start of its file), when it was known. */
  rideStartMs?: number;
  gameFile?: GameFileState;
}

/**
 * - recent: saved within RESUME_RECENT_S;
 * - game-file-growing: the game is still recording the very ride the race was on;
 * - stale: neither; the race is saved to the journal as interrupted.
 */
export type ResumeReason = "recent" | "game-file-growing" | "stale";

export function resumeDecision(e: ResumeEvidence): { resumable: boolean; reason: ResumeReason } {
  const ageS = Math.max(0, (e.nowMs - e.savedAtMs) / 1000);
  if (ageS <= RESUME_RECENT_S) return { resumable: true, reason: "recent" };
  const file = e.gameFile;
  const sameRide = file !== undefined && e.rideStartMs !== undefined && file.startMs === e.rideStartMs;
  const growing = file !== undefined && file.recording && (e.nowMs - file.mtimeMs) / 1000 <= GAME_FILE_FRESH_S;
  if (sameRide && growing && ageS <= RESUME_MAX_S) return { resumable: true, reason: "game-file-growing" };
  return { resumable: false, reason: "stale" };
}

/**
 * The distance to go now. When the game kept recording the same ride, its latest distance says how far the rider
 * went while the app was closed; otherwise the figure saved with the race (undefined when there was none).
 */
export function remainingNowM(
  saved: { raceDistanceM: number; correctionM: number; startDistanceM?: number; rideStartMs?: number; remainingM?: number },
  file?: { startMs?: number; distanceM?: number },
): number | undefined {
  if (
    file?.distanceM !== undefined && saved.startDistanceM !== undefined &&
    saved.rideStartMs !== undefined && file.startMs === saved.rideStartMs
  ) {
    return Math.max(0, saved.raceDistanceM + saved.correctionM - (file.distanceM - saved.startDistanceM));
  }
  return saved.remainingM;
}

/** One second of the game's ride file. */
export interface TimedPower {
  atMs: number;
  power: number;
  hr?: number;
}

export interface GapReport {
  /** The reserve was saved for this time; the gap runs from there to `toMs`, when the race resumed. */
  fromMs: number;
  toMs: number;
  /** Seconds of the gap replayed from recorded power. */
  filledS: number;
  /** Seconds with no recorded power (not in the file, or the file was not found): the reserve was held over them. */
  missingS: number;
  /** The last recorded second used, when there was one. */
  lastSampleMs?: number;
}

/** Both resume and live file updates replay only usable power (see usableValue), in recording order. */
export function recordedPower(samples: readonly TimedPower[], afterMs: number, throughMs: number): TimedPower[] {
  return samples
    .filter((s) => s.atMs > afterMs && s.atMs <= throughMs)
    .flatMap((s) => {
      const power = usableValue("power", s.power);
      return power === undefined ? [] : [{ ...s, power }];
    })
    .sort((a, b) => a.atMs - b.atMs);
}

/**
 * Replays the power recorded while the app was closed into a restored session, through the same W′ model as live
 * samples. `toT` maps a wall-clock time to the session's clock. Samples outside the gap or implausible are left out;
 * pauses longer than the session's MAX_STEP_S stay gaps, so the reserve is never moved by a guess.
 */
export function fillGap(
  session: RaceSession,
  fromMs: number,
  samples: readonly TimedPower[],
  nowMs: number,
  toT: (ms: number) => number,
): GapReport {
  const before = session.snapshot().ridingS;
  let lastSampleMs: number | undefined;
  for (const s of recordedPower(samples, fromMs, nowMs)) {
    const t = toT(s.atMs);
    session.addPower(s.power, t);
    if (s.hr !== undefined) session.addHr(s.hr, t);
    lastSampleMs = s.atMs;
  }
  const filledS = session.snapshot().ridingS - before;
  const spanS = Math.max(0, (nowMs - fromMs) / 1000);
  return {
    fromMs,
    toMs: nowMs,
    filledS,
    missingS: Math.max(0, spanS - filledS),
    ...(lastSampleMs !== undefined && { lastSampleMs }),
  };
}
