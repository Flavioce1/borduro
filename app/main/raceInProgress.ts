import fs from "node:fs/promises";
import path from "node:path";
import { isRecordingFit, parseFitDetailed } from "../../src/history/fit";
import { remainingNowM, resumeDecision, type GameFileState, type TimedPower } from "../../src/race/resume";
import { isReplaySource, type PendingRace, type RaceInProgress, type RaceJournal, type RaceResumeState, type ResumeMessage } from "../shared/api";
import { isJournal, saveRaceIfAbsent, withoutOtherGame, writeFileAtomic } from "./raceJournal";

/**
 * The race in progress, saved in the app's data folder while it goes on (see src/race/resume.ts).
 *
 * Writes are atomic and coalesced: while one is on disk, only the latest state waits, so a burst of events costs at
 * most two writes. A race finished (or settled) in this session is closed: a late save of it, from an answer that
 * arrived after the finish, is ignored.
 */
export class RaceInProgressStore {
  private writing: Promise<void> | undefined;
  private clearCount = 0;
  private clearChain: Promise<void> = Promise.resolve();
  private next: RaceInProgress | undefined;
  private readonly closed = new Set<string>();
  /** Date of the race the file holds, once checked in this session. */
  private known: string | undefined;

  constructor(
    readonly file: string,
    /**
     * Called before the file is first overwritten by another race (a new race started without settling the one left
     * by the last session): that race must not be lost.
     */
    private readonly onReplaced?: (previous: { state: RaceInProgress } | { journal: RaceJournal }) => Promise<void>,
  ) {}

  write(state: RaceInProgress): Promise<void> {
    if (this.closed.has(state.journal.date)) return this.writing ?? Promise.resolve();
    this.next = state;
    this.writing ??= this.drain();
    return this.writing;
  }

  private async drain(): Promise<void> {
    let failure: unknown;
    try {
      while (this.next) {
        const state = this.next;
        this.next = undefined;
        try {
          if (this.known !== state.journal.date) {
            const previous = await this.readAny();
            const journal = previous && ("state" in previous ? previous.state.journal : previous.journal);
            if (previous && journal?.date !== state.journal.date) await this.onReplaced?.(previous);
            this.known = state.journal.date;
          }
          await writeFileAtomic(this.file, JSON.stringify(state));
        } catch (error) {
          failure = error;
        }
      }
    } finally {
      this.writing = undefined;
    }
    if (failure !== undefined) throw failure;
  }

  /** The race in progress, or undefined when there is none or the file cannot be read. */
  async read(): Promise<RaceInProgress | undefined> {
    const found = await this.readAny();
    return found && "state" in found ? found.state : undefined;
  }

  /**
   * Also returns the journal alone of a file that cannot be resumed (another format, a damaged resume state), so
   * the race can still be saved as interrupted.
   */
  async readAny(): Promise<{ state: RaceInProgress } | { journal: RaceJournal } | undefined> {
    try {
      const value: unknown = JSON.parse(await fs.readFile(this.file, "utf8"));
      if (isRaceInProgress(value)) return { state: ofThisVersion(value) };
      if (isRecord(value) && isJournal(value.journal)) return { journal: withoutOtherGame(value.journal) };
    } catch {
      // No file, or not JSON: nothing to resume.
    }
    return undefined;
  }

  /**
   * Removes the race in progress; with a date, that race is closed for the rest of the session, and a file that
   * already holds the next race is left alone.
   */
  clear(date?: string): Promise<void> {
    if (date !== undefined) {
      this.closed.add(date);
      if (this.next?.journal.date === date) this.next = undefined;
    }
    this.clearCount++;
    const run = this.clearChain
      .then(async () => {
        await this.writing?.catch(() => undefined);
        if (date !== undefined && this.known !== undefined && this.known !== date) return;
        await fs.rm(this.file, { force: true });
        this.known = undefined;
      })
      .finally(() => {
        this.clearCount--;
      });
    this.clearChain = run.catch(() => undefined);
    return run;
  }

  get saving(): boolean {
    return this.writing !== undefined || this.clearCount > 0;
  }

  async flush(): Promise<void> {
    while (this.writing || this.clearCount > 0) {
      await Promise.allSettled([this.writing, this.clearChain]);
    }
  }
}

/** The game's ride file of the race, as read at launch or at resume. */
export interface GameRide extends GameFileState {
  file: string;
  samples: TimedPower[];
  /** Ride metres at the file's last record with a distance. */
  lastDistanceM?: number;
}

/**
 * The game's ride file the race was on: among the ride files written since the race started (newest first, at most
 * three are read), the one whose first record is the ride's start. Undefined when the race had no game ride or the
 * file is gone; "unreadable" when files were there but none could be read.
 */
export async function findGameRide(
  activitiesDir: string,
  rideStartMs: number | undefined,
  sinceMs: number,
): Promise<GameRide | "unreadable" | undefined> {
  if (rideStartMs === undefined) return undefined;
  const names = await fs.readdir(activitiesDir).catch(() => [] as string[]);
  const candidates = (
    await Promise.all(
      names
        .filter((name) => name.toLowerCase().endsWith(".fit") && name.toLowerCase() !== "inprogressactivity.fit")
        .map(async (name) => {
          const file = path.join(activitiesDir, name);
          const stat = await fs.stat(file).catch(() => undefined);
          return stat?.isFile() ? { file, mtimeMs: stat.mtimeMs } : undefined;
        }),
    )
  )
    .filter((c): c is { file: string; mtimeMs: number } => c !== undefined && c.mtimeMs >= sinceMs)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, 3);
  let unreadable = false;
  for (const { file, mtimeMs } of candidates) {
    try {
      const buffer = await fs.readFile(file);
      const { startMs, samples } = await parseFitDetailed(buffer);
      if (startMs !== rideStartMs) continue;
      const lastDistanceM = samples.findLast((s) => s.distanceM !== undefined)?.distanceM;
      return {
        file,
        startMs,
        mtimeMs,
        recording: isRecordingFit(buffer.subarray(0, 12)),
        samples: samples.map((s) => ({ atMs: startMs + s.t * 1000, power: s.power, ...(s.hr !== undefined && { hr: s.hr }) })),
        ...(lastDistanceM !== undefined && { lastDistanceM }),
      };
    } catch {
      unreadable = true;
    }
  }
  return unreadable ? "unreadable" : undefined;
}

export interface PendingDeps {
  store: RaceInProgressStore;
  journalDir: string;
  activitiesDir: string;
  nowMs: number;
}

/** A demo plays back a recorded ride for the automated tests: it never belongs in the rider's history. */
const isDemo = (state: RaceInProgress) => state.resume.source.kind === "demo" || isReplaySource(state.journal.source);

/** The finish line was crossed: Borduro was closed before the rider pressed Finish, and nothing is missing. */
const finished = ({ resume }: RaceInProgress) => resume.mode === "race" && resume.remainingM !== undefined && resume.remainingM <= 0;

/**
 * Saves a race that can no longer be resumed to the journal, marked interrupted unless its finish was crossed, with the
 * summary of its last save. A demo or a race that already has a journal file is not saved. Returns the journal saved.
 */
export async function saveInterrupted(found: { state: RaceInProgress } | { journal: RaceJournal }, journalDir: string): Promise<RaceJournal | undefined> {
  const saved = "state" in found ? found.state.journal : found.journal;
  if (("state" in found && isDemo(found.state)) || isReplaySource(saved.source)) return undefined;
  const journal: RaceJournal = "state" in found && finished(found.state) ? saved : { ...saved, interrupted: true };
  return (await saveRaceIfAbsent(journalDir, journal)) ? journal : undefined;
}

/**
 * The race left by the last session, decided at launch: resumable when it was saved recently or the game is still
 * recording its ride; otherwise saved to the journal, see saveInterrupted (a demo is simply dropped).
 */
export async function pendingRace({ store, journalDir, activitiesDir, nowMs }: PendingDeps): Promise<PendingRace | undefined> {
  const found = await store.readAny();
  if (!found) return undefined;
  if (!("state" in found)) {
    const journal = await saveInterrupted(found, journalDir);
    await store.clear(found.journal.date);
    return journal && { kind: "interrupted", journal };
  }
  const { state } = found;
  const { resume } = state;
  const ride = isDemo(state) ? undefined : await findGameRide(activitiesDir, resume.rideStartMs, resume.startedAtMs);
  const game = typeof ride === "object" ? ride : undefined;
  const decision = resumeDecision({
    nowMs,
    savedAtMs: state.savedAtMs,
    ...(resume.rideStartMs !== undefined && { rideStartMs: resume.rideStartMs }),
    ...(game && { gameFile: { ...(game.startMs !== undefined && { startMs: game.startMs }), mtimeMs: game.mtimeMs, recording: game.recording } }),
  });
  if (decision.reason === "stale") {
    const journal = await saveInterrupted(found, journalDir);
    await store.clear(state.journal.date);
    return journal && { kind: "interrupted", journal };
  }
  const sameRide = game !== undefined && game.startMs === resume.rideStartMs;
  const remainingM = resume.mode === "race"
    ? remainingNowM(resume, game && { ...(game.startMs !== undefined && { startMs: game.startMs }), ...(game.lastDistanceM !== undefined && { distanceM: game.lastDistanceM }) })
    : undefined;
  const doneM = resume.mode === "ride" && sameRide && game.lastDistanceM !== undefined && resume.startDistanceM !== undefined
    ? Math.max(0, game.lastDistanceM - resume.startDistanceM)
    : resume.doneM;
  return {
    kind: "resumable",
    journal: state.journal,
    mode: resume.mode,
    reason: decision.reason,
    savedAtMs: state.savedAtMs,
    ...(remainingM !== undefined && { remainingM }),
    ...(doneM !== undefined && { doneM }),
  };
}

/** The race in progress with the power recorded by the game since its reserve was saved. */
export async function resumeRace(store: RaceInProgressStore, activitiesDir: string): Promise<ResumeMessage | undefined> {
  const state = await store.read();
  if (!state) return undefined;
  const { resume } = state;
  if (isDemo(state)) return { state, gap: { unavailable: "demo" } };
  const found = await findGameRide(activitiesDir, resume.rideStartMs, resume.startedAtMs);
  if (found === "unreadable") return { state, gap: { unavailable: "unreadable" } };
  if (!found || resume.balanceAtMs === undefined) return { state, gap: { unavailable: "no-game-file" } };
  const fromMs = resume.balanceAtMs;
  return { state, gap: { samples: found.samples.filter((s) => s.atMs > fromMs) } };
}

/** Ends the race left by the last session without resuming it: saved as finished (unless already saved), or discarded. */
export async function endPendingRace(store: RaceInProgressStore, journalDir: string, action: "save" | "discard"): Promise<RaceJournal | undefined> {
  const state = await store.read();
  if (!state) return undefined;
  const written = action === "save" && !isDemo(state) ? await saveRaceIfAbsent(journalDir, state.journal) : undefined;
  await store.clear(state.journal.date);
  return written ? state.journal : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const optionalNumber = (value: unknown) => value === undefined || isNumber(value);

/**
 * A race saved by an earlier version in a game that is no longer followed: its distance to go carries on as if the rider
 * had typed it, since the ride it was anchored on is no longer read.
 */
function ofThisVersion(state: RaceInProgress): RaceInProgress {
  const { lastOnScreen, ...resume }: RaceResumeState & { lastOnScreen?: unknown } = state.resume;
  if (lastOnScreen !== undefined) {
    delete resume.rideStartMs;
    delete resume.startDistanceM;
    const remainingM = resume.manualRemainingM ?? resume.remainingM;
    if (resume.mode === "race" && remainingM !== undefined) resume.manualRemainingM = remainingM;
  }
  return { ...state, journal: withoutOtherGame(state.journal), resume };
}

/** Checks the shape of a race in progress read from disk; anything else is ignored, never resumed. */
export function isRaceInProgress(value: unknown): value is RaceInProgress {
  if (!isRecord(value) || value.version !== 1 || !isNumber(value.savedAtMs) || !isJournal(value.journal)) return false;
  const r = value.resume;
  if (!isRecord(r) || !isRecord(r.source) || !isRecord(r.model) || !isRecord(r.session)) return false;
  const source = r.source;
  const sourceOk = source.kind === "sensors"
    ? source.fromRideStart === undefined || typeof source.fromRideStart === "boolean"
    : source.kind === "demo" && typeof source.file === "string" && isNumber(source.speed) && source.speed > 0;
  const { session, model } = r;
  const sessionOk = ["balanceJ", "minBalanceJ", "totalJ", "ridingS", "gapS", "durationS"].every((key) => isNumber(session[key])) &&
    optionalNumber(session.lastT) &&
    (session.baseline === undefined || (isRecord(session.baseline) && isNumber(session.baseline.power) && isNumber(session.baseline.hr)));
  const finish = r.finishLine;
  const finishOk = finish === undefined || (
    isRecord(finish) && isNumber(finish.targetM) && isNumber(finish.appliedM) && typeof finish.manual === "boolean" &&
    (finish.finished === undefined || typeof finish.finished === "boolean") &&
    (finish.laps === undefined || finish.laps === null || isNumber(finish.laps))
  );
  return isNumber(r.startedAtMs) && (r.mode === "race" || r.mode === "ride") && isNumber(r.raceDistanceM) && sourceOk &&
    isNumber(model.cp) && model.cp > 0 && isNumber(model.wPrime) && model.wPrime > 0 && sessionOk && finishOk &&
    isNumber(r.correctionM) && Array.isArray(r.notes) && r.notes.every((note) => typeof note === "string") &&
    ["balanceAtMs", "demoT", "demoFirstDistanceM", "rideStartMs", "startDistanceM", "manualRemainingM", "remainingM", "doneM"].every((key) => optionalNumber(r[key])) &&
    (r.corrected === undefined || typeof r.corrected === "boolean") &&
    (r.alerts === undefined || (isRecord(r.alerts) && isRecord(r.alerts.heard) && isRecord(r.alerts.rules)));
}
