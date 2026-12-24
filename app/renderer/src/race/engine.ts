import { ReplaySource } from "../../../../src/adapters/replay";
import type { CourseContext } from "../../../../src/coach/ahead";
import { AlertMonitor } from "../../../../src/coach/alerts";
import { prepareAnswer, type Prepared } from "../../../../src/coach/answer";
import type { Verdict } from "../../../../src/coach/decide";
import { faithful, faithfulSoFar } from "../../../../src/coach/guard";
import { buildLiveFacts } from "../../../../src/coach/live";
import type { CoachRequest } from "../../../../src/coach/request";
import type { RiderFacts } from "../../../../src/coach/rider";
import type { CriticalPowerModel } from "../../../../src/engine/criticalPower";
import { RaceSession } from "../../../../src/live/session";
import { averageSpeed, estimateRemaining, fileReadings, MAX_FILE_LAG_S, type GameProgress } from "../../../../src/race/gameProgress";
import { AutosaveThrottle, fillGap, recordedPower, type AutosaveReason, type GapReport } from "../../../../src/race/resume";
import { FinishLine, type FinishLineState } from "../../../../src/race/routeFinish";
import { clusterRivals } from "../../../../src/rivals/groups";
import { simulateReplayRivals } from "../../../../src/rivals/simulateReplay";
import type { RivalsSnapshot } from "../../../../src/rivals/types";
import { LiveReadings } from "../../../../src/sensors/liveReadings";
import type { Sample } from "../../../../src/types";
import type { CourseMessage, GapUnavailable, RaceInProgress, RaceJournal, ResumeMessage, RideMode } from "../../../shared/api";
import { getLanguage, t, tn } from "../../../shared/i18n";
import { fmtDecimal } from "../format";
import { liveReadings, onValue } from "./liveSensors";
import { isSpeaking } from "./speech";

/**
 * Wires everything together during a race or a ride: data source (sensors or demo), W' balance, heart rate,
 * distance, nearby rivals held in memory, questions and answers (including streaming).
 * A ride has no finish line: no remaining distance, the distance covered instead.
 */

/**
 * - sensors: live race. `fromRideStart`: joining a Zwift ride already under way; the target distance
 *   and the race clock count from the start of the ride (not from the click).
 * - demo: a recorded ride played back, only for the automated UI test and the README screenshots
 *   (enabled by COACH_DEMO_RIDE, never offered in the interface).
 */
export type RaceSource =
  | { kind: "sensors"; fromRideStart?: boolean }
  | { kind: "demo"; file: string; samples: Sample[]; speed: number };

export interface Exchange {
  /** When the question was asked, in race time (s). */
  at: number;
  /** Wall-clock time of the question (ms), used to tell whether the answer is still current. */
  atMs: number;
  /** The rider's feedback after the race. */
  useful?: boolean;
  question: string;
  /** Text computed by the code, shown immediately. */
  quickText: string;
  verdict?: Verdict;
  refused?: boolean;
  /** The coach's sentence (Haiku), updated while streaming, then final. */
  text?: string;
  error?: string;
  /** Time from question to final answer, in milliseconds. */
  ms?: number;
  /** Local Whisper transcription time (voice questions only), in milliseconds. */
  transcribeMs?: number;
  /** Asked before a restart and restored with the race: never read aloud again, never waited for. */
  restored?: boolean;
}

/** How a race came back after a restart: the reserve replayed from the game's file, or why it could not be. */
export type ResumeReport = GapReport & { unavailable?: GapUnavailable };

/** Something the coach said without being asked (see src/coach/alerts.ts). */
export interface AlertEntry {
  /** Race time (s) and wall-clock time (ms) of the alert. */
  at: number;
  atMs: number;
  /** Stable name of the rule that spoke ("reserve-below-25"), for tuning from the journal. */
  rule: string;
  text: string;
  /** The rider's feedback after the race. */
  useful?: boolean;
}

/** A repeat of the same question is ignored for this long while its answer is still pending. */
const REPEAT_ASK_MS = 1500;
/** The alert rules look at the ride this often. */
const ALERT_TICK_MS = 500;
/** The race in progress is considered for saving this often (see AutosaveThrottle for how often it is written). */
const AUTOSAVE_TICK_MS = 1000;

/**
 * The game first writes a ride file about 40 s into the ride: a ride this young when Start is pressed (or one that
 * begins after it) is raced from its start.
 */
const RIDE_JUST_STARTED_MS = 60_000;

/** A gradient read from the game file is passed on for this long after its record. */
const GRADE_MAX_AGE_MS = 60_000;

export interface Progress {
  remainingM: number;
  /** Average speed over 5 min, used to estimate the time remaining. */
  speedKmh: number;
  /** Lag of the distance source, in seconds (game file). */
  lagS: number;
  /** Zwift is logging no position: the distance moves on at the recent speed. */
  estimated?: boolean;
  /** The game logged the last lap of the route as complete: the finish is reached. */
  finished?: boolean;
}

export class RaceEngine {
  readonly session: RaceSession;
  readonly readings: LiveReadings;
  readonly exchanges: Exchange[] = [];
  /** Alerts said during the ride, oldest first. */
  readonly alerts: AlertEntry[] = [];
  /** Set by the race window while the rider records a voice question or it is being transcribed. */
  listening = false;
  readonly startedAt: number;
  /** Set when the race was resumed after a restart. */
  readonly resumed: ResumeReport | undefined;
  bonked?: boolean;
  note?: string;
  notes: string[] = [];

  private stops: (() => void)[] = [];
  private game: GameProgress | undefined;
  private startDistanceM: number | undefined;
  /** The distance to go the rider typed, brought up to `atMs`, until the game's odometer takes over. */
  private manual: { remainingM: number; atMs: number } | undefined;
  /** The rider corrected the distance: Sauce's figure, the one they corrected, no longer replaces it. */
  private corrected = false;
  /** Where the game puts the finish, from its log (see src/race/routeFinish.ts). */
  private readonly finishLine = new FinishLine();
  private demoRecent: Sample[] = [];
  private demoLast: Sample | undefined;
  private demoFirstDistance: number | undefined;
  private rivalsSnapshot: RivalsSnapshot | undefined;
  private course: CourseMessage | undefined;
  private lastBlePowerMs = 0;
  private lastSaucePowerMs = 0;
  private lastBleHrMs = 0;
  private lastFileRecordMs: number;
  private pendingStreams = new Map<string, { exchange: Exchange; request: CoachRequest }>();
  private reqCounter = 0;
  private lastTargetRiderId: string | undefined;
  private readonly monitor: AlertMonitor | undefined;
  /** When the last answer to a question arrived (ms): alerts let it sink in. */
  private lastAnswerMs: number | undefined;
  private readonly autosaveThrottle = new AutosaveThrottle();
  private stopped = false;
  /** The game ride the start distance belongs to (first record of its file). */
  private anchorRideStartMs: number | undefined;
  /** Joining a ride under way: the race clock counts from the start of that game ride. */
  private clockRideStartMs: number | undefined;
  /** Distance to go when the race was saved, to anchor it again if the game started another ride meanwhile. */
  private resumedRemainingM: number | undefined;
  /** Demo resumed: file time of the last sample played before the restart. */
  private demoResumeT: number | undefined;

  constructor(
    readonly model: CriticalPowerModel,
    readonly raceDistanceM: number,
    readonly source: RaceSource,
    private readonly onChange: () => void,
    /** Power increase used for "can I attack?" when no number is given (setting). */
    private readonly attackDeltaW?: number,
    /** Rider weight (kg), to compare W/kg with rivals. */
    private readonly weightKg?: number,
    /** The rider's profile and history (computed by the main process), sent with every question. */
    private readonly rider?: RiderFacts,
    readonly mode: RideMode = "race",
    /** The coach speaks first (setting): alerts decided by fixed rules, without a question. */
    alerts = false,
    /** A race saved before a restart, carried on from where it was (see restore). */
    resume?: ResumeMessage,
  ) {
    if (alerts) this.monitor = new AlertMonitor();
    if (source.kind === "sensors" && source.fromRideStart) this.startDistanceM = 0;
    this.session = new RaceSession(model);
    this.readings = source.kind === "sensors" ? liveReadings : new LiveReadings();
    this.startedAt = resume?.state.resume.startedAtMs ?? Date.now();
    this.resumed = resume && this.restore(resume);
    this.lastFileRecordMs = this.resumed?.lastSampleMs ?? resume?.state.resume.balanceAtMs ?? this.startedAt - 1;
  }

  /**
   * Carries on a race saved before a restart: distance anchor and corrections, journal entries, the alerts' memory,
   * and the W′ balance, with the power the game recorded while the app was closed replayed into it. Seconds that
   * the game's file does not hold are a gap: the reserve is held over them, as during a sensor dropout.
   */
  private restore({ state, gap }: ResumeMessage): ResumeReport {
    const r = state.resume;
    this.startDistanceM = r.startDistanceM;
    // The race went on while the app was closed: the typed distance catches up as soon as a speed is known.
    if (r.manualRemainingM !== undefined) this.manual = { remainingM: r.manualRemainingM, atMs: state.savedAtMs };
    this.corrected = r.manualRemainingM !== undefined || r.finishLine?.manual === true;
    this.anchorRideStartMs = r.rideStartMs;
    if (this.source.kind === "sensors" && this.source.fromRideStart) this.clockRideStartMs = r.rideStartMs;
    this.resumedRemainingM = r.remainingM;
    if (r.finishLine) this.finishLine.restore(r.finishLine);
    this.notes = [...r.notes, "Resumed after a restart."];
    const { journal } = state;
    if (journal.bonked !== undefined) this.bonked = journal.bonked;
    if (journal.note) this.note = journal.note;
    for (const e of journal.exchanges) {
      this.exchanges.unshift({
        at: e.atS,
        atMs: this.startedAt + e.atS * 1000,
        question: e.question,
        quickText: e.quickText,
        ...(e.text !== undefined && { text: e.text }),
        ...(isVerdict(e.verdict) && { verdict: e.verdict }),
        ...(e.refused !== undefined && { refused: e.refused }),
        ...(e.ms !== undefined && { ms: e.ms }),
        ...(e.transcribeMs !== undefined && { transcribeMs: e.transcribeMs }),
        ...(e.useful !== undefined && { useful: e.useful }),
        restored: true,
      });
    }
    for (const a of journal.alerts ?? []) {
      this.alerts.push({ at: a.atS, atMs: this.startedAt + a.atS * 1000, rule: a.rule, text: a.text, ...(a.useful !== undefined && { useful: a.useful }) });
    }
    if (this.monitor && r.alerts) this.monitor.restore(r.alerts);

    // Nothing to replay: no power before the restart (a fresh session is the truth), or a recorded ride that plays on
    // from where it stopped, on its own time.
    const nothing = (): ResumeReport => ({ fromMs: state.savedAtMs, toMs: Date.now(), filledS: 0, missingS: 0, ...("unavailable" in gap && { unavailable: gap.unavailable }) });
    if (r.session.lastT === undefined) return nothing();
    if (this.source.kind === "demo") {
      this.session.restore(r.session, r.session.lastT);
      this.demoResumeT = r.demoT;
      this.demoFirstDistance = r.demoFirstDistanceM;
      return nothing();
    }
    const nowMs = Date.now();
    const nowT = performance.now() / 1000;
    const toT = (ms: number) => nowT - (nowMs - ms) / 1000;
    const fromMs = r.balanceAtMs ?? state.savedAtMs;
    this.session.restore(r.session, toT(fromMs));
    if ("samples" in gap && r.balanceAtMs !== undefined) return fillGap(this.session, fromMs, gap.samples, nowMs, toT);
    const spanS = Math.max(0, (nowMs - fromMs) / 1000);
    return { fromMs, toMs: nowMs, filledS: 0, missingS: spanS, unavailable: "samples" in gap ? "no-game-file" : gap.unavailable };
  }

  get hasFreshRivals(): boolean {
    return this.rivalsSnapshot !== undefined && Date.now() - this.rivalsSnapshot.updatedAtMs < 15_000;
  }

  /** Nearby riders sorted ahead first, behind last; empty when the data is stale. */
  nearbyRiders() {
    if (!this.rivalsSnapshot || Date.now() - this.rivalsSnapshot.updatedAtMs > 15_000) return [];
    return [...this.rivalsSnapshot.nearby].sort((a, b) => b.gapS - a.gapS);
  }

  get myWeightKg(): number | undefined {
    return this.weightKg;
  }

  /** Discreet label for the active source (Zwift live, Sauce, or the game-file fallback). */
  sourceLabel(): string {
    if (this.source.kind === "demo") return t("Demo ×{speed}", { speed: this.source.speed });
    const now = Date.now();
    if (now - this.lastBlePowerMs <= 5000) return t("Zwift live");
    if (now - this.lastSaucePowerMs <= 8000) return t("Zwift live · Sauce");
    if (this.game && now - this.game.lastSampleMs < 90_000) return t("Zwift live · file");
    return t("Zwift live");
  }

  groupAheadSummary(): string | undefined {
    if (!this.rivalsSnapshot || Date.now() - this.rivalsSnapshot.updatedAtMs > 15_000) return undefined;
    const ahead = clusterRivals(this.rivalsSnapshot.nearby).groupAhead;
    if (!ahead) return undefined;
    const watts = ahead.avgPowerW !== undefined ? ` · ${Math.round(ahead.avgPowerW)} W` : "";
    return tn(ahead.size, "+{gap} s ({n} rider{watts})", "+{gap} s ({n} riders{watts})", { gap: fmtDecimal(ahead.gapS), watts });
  }

  /** Resets the remaining distance mid-race (useful when Zwift is slow to sync its file). */
  calibrateRemainingKm(km: number): void {
    if (!(km > 0) || !Number.isFinite(km)) return;
    const remainingM = km * 1000;
    // The rider's figure wins over the game's log from now on; the correction already applied stays in it.
    const correctionM = this.finishState().correctionM;
    this.finishLine.freeze();
    const now = Date.now();
    this.corrected = true;
    const fileLagS = this.game ? Math.max(0, (now - this.game.lastSampleMs) / 1000) : Infinity;
    // Zwift file too old: anchoring to it would leave the distance unknown. The typed value moves on by itself.
    if (this.source.kind === "sensors" && this.game && fileLagS <= MAX_FILE_LAG_S) {
      const currentM = this.game.distanceM + (this.game.speedKmh / 3.6) * fileLagS;
      this.startDistanceM = currentM - (this.raceDistanceM + correctionM - remainingM);
      this.manual = undefined;
    } else {
      this.manual = { remainingM, atMs: now };
    }
    this.notes.push(`Remaining distance set to ${km} km.`);
    this.onChange();
    this.autosave("event");
  }

  start(): void {
    const autosave = setInterval(() => this.autosave("tick"), AUTOSAVE_TICK_MS);
    this.stops.push(() => clearInterval(autosave));
    this.autosave("tick");
    if (this.monitor) {
      const id = setInterval(() => this.checkAlerts(), ALERT_TICK_MS);
      this.stops.push(() => clearInterval(id));
    }
    this.stops.push(
      window.coach.onCoachDelta(({ requestId, text }) => {
        const stream = this.pendingStreams.get(requestId);
        if (!stream) return;
        // Shown and read sentence by sentence, each one checked against the facts first (see src/coach/guard.ts).
        const checked = faithfulSoFar(text, stream.request);
        if (checked === undefined) this.pendingStreams.delete(requestId);
        if (!checked || checked === stream.exchange.text) return;
        stream.exchange.text = checked;
        this.onChange();
      }),
    );

    if (this.source.kind === "sensors") {
      this.stops.push(
        onValue((metric, value, t) => {
          if (metric === "power") {
            this.lastBlePowerMs = Date.now();
            this.session.addPower(value, t);
          } else if (metric === "hr") {
            this.lastBleHrMs = Date.now();
            this.session.addHr(value, t);
          }
        }),
      );
      this.stops.push(window.coach.onGameProgress((m) => this.onGame(m.progress)));
      this.stops.push(window.coach.onRivals((snap) => this.onRivals(snap)));
      this.stops.push(window.coach.onCourse((c) => (this.course = c)));
      void window.coach.getLiveGame().then(
        ({ game, rivals, course }) => {
          if (game?.progress) this.onGame(game.progress);
          if (rivals) this.onRivals(rivals);
          if (course) this.course ??= course;
        },
        () => undefined,
      );
    } else {
      const from = this.demoResumeT;
      const samples = from === undefined ? this.source.samples : this.source.samples.filter((s) => s.t > from);
      const demo = new ReplaySource(samples, this.source.speed);
      this.stops.push(() => demo.stop());
      void demo.start((s) => this.onDemoSample(s));
    }
  }

  stop(): void {
    this.stopped = true;
    this.stops.forEach((s) => s());
    this.stops = [];
    // Privacy: clear rival data from memory right away.
    this.rivalsSnapshot = undefined;
    this.pendingStreams.clear();
  }

  private onRivals(snap: RivalsSnapshot) {
    this.rivalsSnapshot = snap;
    const self = snap.self;
    if (!self) return;
    const now = Date.now();
    // Automatic fallback: if no Bluetooth sensor has sent power for 5 s, read it from Sauce.
    if (now - this.lastBlePowerMs > 5000 && self.powerW !== undefined) {
      this.lastSaucePowerMs = now;
      this.readings.set("power", self.powerW, now);
      // Same clock as the Bluetooth sensors (liveSensors); otherwise the session discards their readings.
      this.session.addPower(self.powerW, performance.now() / 1000);
      if (self.hr !== undefined && now - this.lastBleHrMs > 5000) {
        this.readings.set("hr", self.hr, now);
        this.session.addHr(self.hr, performance.now() / 1000);
      }
      if (self.cadence !== undefined) this.readings.set("cadence", self.cadence, now);
    }
  }

  private onGame(p: GameProgress | undefined) {
    // A ride already over when the race started is not the one being raced.
    if (!p || (p.saved && p.rideStartMs !== this.anchorRideStartMs)) return;
    const now = Date.now();
    const lagS = (now - p.lastSampleMs) / 1000;
    if (this.source.kind === "sensors" && this.source.fromRideStart) this.clockRideStartMs ??= p.rideStartMs;
    if (p.rideStartMs !== undefined && this.anchorRideStartMs !== undefined && p.rideStartMs !== this.anchorRideStartMs && this.startDistanceM !== undefined && !this.finishLine.finished) {
      // The game started another ride (it restarted while the race was saved): the start distance belongs to the old
      // file. The race is anchored again on the distance to go it had, and the learned finish no longer applies.
      const remainingM = this.progress()?.remainingM ?? this.resumedRemainingM;
      this.startDistanceM = undefined;
      if (this.mode === "race" && remainingM !== undefined) this.manual = { remainingM, atMs: now };
      // That distance already includes the correction learned on the old file: it must not be added a second time.
      this.finishLine.restore({ laps: null, targetM: 0, appliedM: 0, manual: true });
      this.notes.push("The game started another ride: distance anchored again.");
    }
    this.game = p;
    if ((this.startDistanceM === undefined || this.manual) && lagS < 90) {
      const currentM = p.distanceM + (p.speedKmh / 3.6) * lagS;
      const manualM = this.advanceManual(now);
      if (manualM !== undefined) {
        this.startDistanceM = currentM - (this.raceDistanceM + this.finishState(now).correctionM - manualM);
        this.manual = undefined;
      } else {
        // What was ridden before the file first showed up belongs to the race too.
        const fromItsStart = p.rideStartMs !== undefined && p.rideStartMs >= this.startedAt - RIDE_JUST_STARTED_MS;
        this.startDistanceM = fromItsStart ? 0 : currentM;
      }
      this.notes.push("Start aligned with the Zwift odometer.");
    }
    if (p.rideStartMs !== undefined && this.startDistanceM !== undefined) this.anchorRideStartMs = p.rideStartMs;
    if (now - this.lastBlePowerMs <= 5000 || now - this.lastSaucePowerMs <= 8000) return;

    const atMs = p.fileSampleMs ?? p.lastSampleMs;
    if (now - atMs >= MAX_FILE_LAG_S * 1000) return;
    const after = Math.max(this.lastFileRecordMs, this.lastBlePowerMs, this.lastSaucePowerMs);
    // A cached distance tick at startup may have only the last record.
    const file = fileReadings(p, now);
    const records = p.fileRecords ?? (file ? [{ atMs, power: file.powerW, hr: file.hr }] : []);
    const nowT = performance.now() / 1000;
    for (const s of recordedPower(records, after, now + 1000)) {
      // FIT timestamps have second precision. Keep the original time for deduplication even when clamped.
      if (s.atMs <= this.lastFileRecordMs) continue;
      this.lastFileRecordMs = s.atMs;
      const ms = Math.min(s.atMs, now);
      const t = nowT - (now - ms) / 1000;
      const fileUntilMs = ms + MAX_FILE_LAG_S * 1000;
      this.session.addPower(s.power, t);
      this.readings.set("power", s.power, ms, fileUntilMs);
      if (s.hr !== undefined && now - this.lastBleHrMs > 5000 && s.atMs > this.lastBleHrMs) {
        this.session.addHr(s.hr, t);
        this.readings.set("hr", s.hr, ms, fileUntilMs);
      }
      if (s.atMs === atMs && p.lastCadence !== undefined) this.readings.set("cadence", p.lastCadence, ms, fileUntilMs);
    }
  }

  private onDemoSample(s: Sample) {
    const now = Date.now();
    this.readings.set("power", s.power, now);
    if (s.hr !== undefined) this.readings.set("hr", s.hr, now);
    if (s.cadence !== undefined) this.readings.set("cadence", s.cadence, now);
    this.session.addPower(s.power, s.t);
    if (s.hr !== undefined) this.session.addHr(s.hr, s.t);
    this.rivalsSnapshot = simulateReplayRivals(s, now);
    if (s.distanceM !== undefined) {
      this.demoFirstDistance ??= s.distanceM;
      this.demoRecent.push(s);
      while (this.demoRecent.length > 0 && (this.demoRecent[0] as Sample).t < s.t - 300) this.demoRecent.shift();
    }
    this.demoLast = s;
  }

  /** Remaining distance and speed, or undefined when unknown (always in a ride, which has no finish). */
  progress(): Progress | undefined {
    if (this.mode === "ride") return undefined;
    if (this.source.kind === "demo") {
      const last = this.demoRecent[this.demoRecent.length - 1];
      if (!last || last.distanceM === undefined) return undefined;
      const speedKmh = averageSpeed(this.demoRecent, 300);
      const covered = last.distanceM - (this.demoFirstDistance ?? 0);
      return { remainingM: Math.max(0, this.raceDistanceM - covered), speedKmh, lagS: 0 };
    }
    const now = Date.now();
    // Exact remaining distance of the Zwift race from Sauce (takes priority unless manually reset)
    const self = this.selfFromSauce(now);
    if (self?.remainingM !== undefined && !this.corrected) {
      return { remainingM: self.remainingM, speedKmh: this.recentSpeedKmh(now) ?? 0, lagS: 0 };
    }
    // The rider's figure comes first: with one in force, the game's odometer is the one that was silent or wrong.
    const manualM = this.advanceManual(now);
    if (manualM !== undefined) return { remainingM: manualM, speedKmh: this.recentSpeedKmh(now) ?? 0, lagS: 0, estimated: true };
    if (this.game && this.startDistanceM !== undefined) {
      const finish = this.finishState(now);
      const r = estimateRemaining(Math.max(1, this.raceDistanceM + finish.correctionM), this.startDistanceM, this.game, now);
      if (finish.finished) return { remainingM: 0, speedKmh: this.game.trendSpeedKmh, lagS: r?.lagS ?? 0, finished: true };
      if (r) {
        return { remainingM: r.remainingM, speedKmh: this.game.trendSpeedKmh, lagS: r.lagS, ...(this.game.estimated && { estimated: true }) };
      }
    }
    // Corrected, but the odometer went silent since: Sauce's own figure is still better than none.
    if (self?.remainingM !== undefined) return { remainingM: self.remainingM, speedKmh: this.recentSpeedKmh(now) ?? 0, lagS: 0 };
    return undefined;
  }

  private selfFromSauce(now: number) {
    return this.rivalsSnapshot && now - this.rivalsSnapshot.updatedAtMs < 15_000 ? this.rivalsSnapshot.self : undefined;
  }

  /** Speed to use without the game's odometer: Sauce's, or the last trend read from the game's file. */
  private recentSpeedKmh(now: number): number | undefined {
    return this.selfFromSauce(now)?.speedKmh ?? this.game?.trendSpeedKmh;
  }

  /** Moves the typed distance on by the road ridden since the last call; undefined when none is in force. */
  private advanceManual(now: number): number | undefined {
    const speedKmh = this.recentSpeedKmh(now);
    // Without any speed yet, the time is kept to catch up once one is known.
    if (!this.manual || speedKmh === undefined) return this.manual?.remainingM;
    const dtS = Math.max(0, (now - this.manual.atMs) / 1000);
    this.manual = { remainingM: Math.max(0, this.manual.remainingM - (speedKmh / 3.6) * dtS), atMs: now };
    return this.manual.remainingM;
  }

  /**
   * The finish as the game's log places it, for a race on the route being ridden: a correction of the race distance
   * and whether the game logged the finish. While the course of this ride is not known (just after a restart, or once
   * the ride is saved in the game), what was already learned holds: dropping it would make the distance jump.
   */
  private finishState(now = Date.now()): FinishLineState {
    const c = this.course;
    const g = this.game;
    if (this.mode === "ride" || this.source.kind === "demo") return { correctionM: 0, finished: false };
    if (this.startDistanceM === undefined || !c?.finish || !g || c.rideStartMs === undefined || c.rideStartMs !== g.rideStartMs) return this.finishLine.state();
    return this.finishLine.update(c.route, c.finish, this.startDistanceM + this.raceDistanceM, now);
  }

  /** Recent in-game speed (km/h; last ~16 s live, 30 s in the demo), undefined when the source is too old. */
  liveSpeedKmh(): number | undefined {
    if (this.source.kind === "demo") return this.demoRecent.length > 1 ? averageSpeed(this.demoRecent, 30) : undefined;
    if (!this.game || Date.now() - this.game.lastSampleMs > MAX_FILE_LAG_S * 1000) return undefined;
    return this.game.speedKmh;
  }

  /** Distance covered since the start (m), or undefined when the game's distance is unknown or too old. */
  doneM(): number | undefined {
    if (this.source.kind === "demo") {
      const last = this.demoRecent[this.demoRecent.length - 1];
      return last?.distanceM === undefined ? undefined : last.distanceM - (this.demoFirstDistance ?? 0);
    }
    const now = Date.now();
    if (!this.game || this.startDistanceM === undefined) return undefined;
    const lagS = Math.max(0, (now - this.game.lastSampleMs) / 1000);
    if (lagS > MAX_FILE_LAG_S) return undefined;
    return Math.max(0, this.game.distanceM - this.startDistanceM + (this.game.speedKmh / 3.6) * lagS);
  }

  /**
   * The route profile and the rider's place on it, in the game file's distance (lead-in included). Only a profile
   * built with this very ride counts: one from another ride, or from before it, says nothing of this position.
   */
  courseContext(): CourseContext | undefined {
    const c = this.course;
    const g = this.game;
    if (this.source.kind === "demo" || !c?.profile || !g || c.rideStartMs === undefined || c.rideStartMs !== g.rideStartMs) return undefined;
    const lagS = Math.max(0, (Date.now() - g.lastSampleMs) / 1000);
    if (lagS > MAX_FILE_LAG_S) return undefined;
    return { profile: c.profile, ...(c.road && { road: c.road }), positionM: g.distanceM + (g.speedKmh / 3.6) * lagS };
  }

  /**
   * Gradient of the last 200 m ridden, from the game file. The file is written about every 40 s: an older
   * record describes another part of the road, so it is left out rather than passed as current.
   */
  gradePct(): number | undefined {
    const g = this.game;
    if (this.source.kind === "demo" || g?.gradePct === undefined || g.fileSampleMs === undefined) return undefined;
    return Date.now() - g.fileSampleMs <= GRADE_MAX_AGE_MS ? g.gradePct : undefined;
  }

  /** Elapsed race time, in seconds (file time in the demo). */
  elapsedS(): number {
    if (this.source.kind === "demo") return this.demoLast?.t ?? this.demoResumeT ?? 0;
    return (Date.now() - (this.clockRideStartMs ?? this.startedAt)) / 1000;
  }

  /**
   * Lets the alert rules look at the ride. They read the same live facts as a question (a lost signal has no value),
   * and stay silent while the coach speaks, the rider asks or records, or an answer has just come.
   */
  private checkAlerts(): void {
    if (!this.monitor) return;
    const nowMs = Date.now();
    const { power, hr, cadence } = this.readings.snapshot(nowMs);
    const live = buildLiveFacts({
      power,
      hr,
      cadence,
      balancePercent: this.session.balancePercent,
      avg30s: this.session.average(30),
      avg3min: this.session.average(180),
      avg5min: this.session.average(300),
      hrDriftPct: this.session.hrDriftPercent(),
    });
    const pending = this.exchanges[0] !== undefined && this.exchanges[0].ms === undefined && !this.exchanges[0].restored;
    const progress = this.progress();
    const course = this.courseContext();
    const alert = this.monitor.tick(
      {
        nowS: nowMs / 1000,
        mode: this.mode,
        language: getLanguage(),
        model: this.model,
        balanceJ: this.session.balanceJ,
        live,
        fileActive: { power: power.fileActive, hr: hr.fileActive },
        ...(this.rider && { rider: this.rider }),
        ...(progress && { progress }),
        ...(course && { course }),
      },
      {
        busy: pending || this.listening || isSpeaking(),
        ...(this.lastAnswerMs !== undefined && { lastAnswerS: this.lastAnswerMs / 1000 }),
      },
    );
    if (!alert) return;
    this.alerts.push({ at: this.elapsedS(), atMs: nowMs, rule: alert.rule, text: alert.text });
    this.onChange();
    this.autosave("event");
  }

  /**
   * Saves the race in progress, so a crash, a quit or a restart does not lose it: every AUTOSAVE_INTERVAL_MS, and at
   * once on a question, an answer, an alert or a correction. Nothing once the race is over; a failed write is retried
   * on the next one.
   */
  private autosave(reason: AutosaveReason): void {
    if (this.stopped || !this.autosaveThrottle.due(Date.now(), reason)) return;
    try {
      void window.coach.autosaveRace(this.inProgress()).catch(() => undefined);
    } catch {
      // The race goes on without its autosave rather than stop on it.
    }
  }

  /** The race as saved while it goes on: its journal so far and what the engine needs to carry it on. */
  inProgress(nowMs = Date.now()): RaceInProgress {
    const session = this.session.snapshot();
    const finishLine = this.finishLine.snapshot();
    const remainingM = this.progress()?.remainingM;
    const doneM = this.doneM();
    const demo = this.source.kind === "demo" ? this.source : undefined;
    const demoT = this.demoLast?.t ?? this.demoResumeT;
    return {
      version: 1,
      savedAtMs: nowMs,
      journal: this.journal(),
      resume: {
        startedAtMs: this.startedAt,
        mode: this.mode,
        raceDistanceM: this.raceDistanceM,
        source: demo
          ? { kind: "demo", file: demo.file, speed: demo.speed }
          : { kind: "sensors", ...(this.source.kind === "sensors" && this.source.fromRideStart && { fromRideStart: true }) },
        model: { cp: this.model.cp, wPrime: this.model.wPrime },
        session,
        // The session runs on the monotonic clock: its last sample, in wall-clock time, is where a gap would begin.
        ...(!demo && session.lastT !== undefined && { balanceAtMs: Math.round(nowMs - (performance.now() / 1000 - session.lastT) * 1000) }),
        ...(demo && demoT !== undefined && { demoT }),
        ...(demo && this.demoFirstDistance !== undefined && { demoFirstDistanceM: this.demoFirstDistance }),
        ...(this.anchorRideStartMs !== undefined && { rideStartMs: this.anchorRideStartMs }),
        ...(this.startDistanceM !== undefined && { startDistanceM: this.startDistanceM }),
        ...(this.manual && { manualRemainingM: this.manual.remainingM }),
        finishLine,
        correctionM: finishLine.appliedM,
        ...(remainingM !== undefined && { remainingM }),
        ...(doneM !== undefined && { doneM }),
        ...(this.monitor && { alerts: this.monitor.snapshot() }),
        notes: [...this.notes],
      },
    };
  }

  /** Journal saved on the computer (summary and questions, no time series of readings). */
  journal(): RaceJournal {
    return {
      date: new Date(this.startedAt).toISOString(),
      source: this.source.kind === "demo" ? `replay ${this.source.file}` : "sensors",
      raceDistanceM: this.raceDistanceM,
      ...(this.mode === "ride" && { mode: "ride" as const }),
      summary: roundSummary(this.session.summary()),
      ...(this.bonked !== undefined && { bonked: this.bonked }),
      ...(this.note && { note: this.note }),
      exchanges: [...this.exchanges].reverse().map((e) => ({
        atS: Math.round(e.at),
        question: e.question,
        quickText: e.quickText,
        ...(e.text !== undefined && { text: e.text }),
        ...(e.verdict !== undefined && { verdict: e.verdict }),
        ...(e.refused !== undefined && { refused: e.refused }),
        ...(e.ms !== undefined && { ms: Math.round(e.ms) }),
        ...(e.transcribeMs !== undefined && { transcribeMs: Math.round(e.transcribeMs) }),
        ...(e.useful !== undefined && { useful: e.useful }),
      })),
      ...(this.alerts.length > 0 && {
        alerts: this.alerts.map((a) => ({
          atS: Math.round(a.at),
          rule: a.rule,
          text: a.text,
          ...(a.useful !== undefined && { useful: a.useful }),
        })),
      }),
    };
  }

  async ask(question: string, options?: { transcribeMs?: number; targetRiderId?: string }): Promise<Exchange> {
    const t0 = performance.now();
    const now = Date.now();
    const prev = this.exchanges[0];
    if (
      prev &&
      !prev.restored &&
      prev.ms === undefined &&
      now - prev.atMs < REPEAT_ASK_MS &&
      prev.question.trim().toLowerCase() === question.trim().toLowerCase() &&
      this.lastTargetRiderId === options?.targetRiderId
    ) {
      return prev;
    }
    let prepared: Prepared;
    try {
      prepared = prepareAnswer(question, {
        model: this.model,
        power: this.readings.get("power", now),
        hr: this.readings.get("hr", now),
        cadence: this.readings.get("cadence", now),
        balanceJ: this.session.balanceJ,
        avg30s: this.session.average(30),
        avg3min: this.session.average(180),
        avg5min: this.session.average(300),
        balanceTrend: this.session.balanceTrendPercent(),
        hrDriftPct: this.session.hrDriftPercent(),
        weightKg: this.weightKg,
        mode: this.mode,
        ...(this.rider && { rider: this.rider }),
        speedKmh: this.liveSpeedKmh(),
        elapsedS: this.elapsedS(),
        doneM: this.doneM(),
        gradePct: this.gradePct(),
        progress: this.progress(),
        course: this.courseContext(),
        rivals: this.rivalsSnapshot,
        targetRiderId: options?.targetRiderId,
        nowMs: now,
        defaultDeltaW: this.attackDeltaW,
        language: getLanguage(),
      });
    } catch (e) {
      console.error("Could not prepare answer:", e);
      prepared = { kind: "refuse", text: t("Could not compute an answer.") };
    }
    const ex: Exchange = {
      at: this.elapsedS(),
      atMs: now,
      question,
      quickText: prepared.kind === "ready" ? prepared.quickText : prepared.text,
      ...(options?.transcribeMs !== undefined && { transcribeMs: options.transcribeMs }),
    };
    this.exchanges.unshift(ex);
    this.lastTargetRiderId = options?.targetRiderId;
    if (prepared.kind === "refuse") {
      ex.refused = true;
      ex.ms = performance.now() - t0 + (options?.transcribeMs ?? 0);
      this.lastAnswerMs = Date.now();
      this.onChange();
      this.autosave("event");
      return ex;
    }
    this.autosave("event");
    const kind = prepared.request.kind;
    if (kind === "attack" || kind === "hold" || kind === "zone") ex.verdict = prepared.request.facts.verdict;
    else if (prepared.request.kind === "bridge") {
      const v = prepared.request.facts.verdict;
      ex.verdict = v === "bridge" ? "go" : v === "wait" ? "partial" : "no";
    }
    this.onChange();
    const requestId = `req-${++this.reqCounter}`;
    const { request } = prepared;
    this.pendingStreams.set(requestId, { exchange: ex, request });
    try {
      const r = await window.coach.phrase(request, requestId);
      if (r.text && faithful(r.text, request)) ex.text = prepared.note ? `${r.text} ${prepared.note}` : r.text;
      else if (r.text) {
        // The model got a figure or the decision wrong: the text computed by the code is the answer.
        delete ex.text;
        ex.error = "The model's sentence did not match the facts";
      } else {
        delete ex.text;
        ex.error = r.error ?? "No response from the server";
      }
    } catch (e) {
      delete ex.text;
      ex.error = e instanceof Error ? e.message : String(e);
    } finally {
      this.pendingStreams.delete(requestId);
    }
    ex.ms = performance.now() - t0 + (options?.transcribeMs ?? 0);
    this.lastAnswerMs = Date.now();
    this.onChange();
    this.autosave("event");
    return ex;
  }
}

const isVerdict = (value: string | undefined): value is Verdict => value === "go" || value === "partial" || value === "no";

function roundSummary(s: RaceJournal["summary"]): RaceJournal["summary"] {
  return {
    durationS: Math.round(s.durationS),
    avgPower: s.avgPower === undefined ? undefined : Math.round(s.avgPower),
    minBalancePercent: Math.round(s.minBalancePercent),
    gapS: Math.round(s.gapS),
  };
}
