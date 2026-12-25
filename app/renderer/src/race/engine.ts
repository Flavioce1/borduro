import type { CourseContext } from "../../../../src/coach/ahead";
import { AlertMonitor } from "../../../../src/coach/alerts";
import { prepareAnswer, type AnswerContext, type Prepared } from "../../../../src/coach/answer";
import { withoutRiders } from "../../../../src/coach/free";
import { buildLiveFacts } from "../../../../src/coach/live";
import type { RiderFacts } from "../../../../src/coach/rider";
import type { DemoRace } from "../../../../src/demo/demoRace";
import type { CriticalPowerModel } from "../../../../src/engine/criticalPower";
import { RaceSession } from "../../../../src/live/session";
import { isRaceTrace, type RaceTrace } from "../../../../src/live/trace";
import { fileReadings, MAX_FILE_LAG_S, type GameProgress } from "../../../../src/race/gameProgress";
import { AutosaveThrottle, fillGap, recordedPower, type AutosaveReason, type GapReport } from "../../../../src/race/resume";
import { completeStretch, isRiddenRoad, riddenRoad, type RiddenRoad, type RiddenStretch } from "../../../../src/race/ridden";
import { RideClock } from "../../../../src/race/rideClock";
import { GAME_NAMES, isGameApp, type GameApp } from "../../../../src/game/running";
import { ZWIFT_LOG_FRESH_MS } from "../../../../src/game/zwift";
import type { ScreenReading } from "../../../../src/screen/tracker";
import { clusterRivals } from "../../../../src/rivals/groups";
import { simulateReplayRivals } from "../../../../src/rivals/simulateReplay";
import type { RivalsSnapshot } from "../../../../src/rivals/types";
import { inRange, LiveReadings, SCREEN_STALE_MS } from "../../../../src/sensors/liveReadings";
import type { Sample } from "../../../../src/types";
import type { GapUnavailable, RaceInProgress, RaceJournal, ResumeMessage, RideMode } from "../../../shared/api";
import { getLanguage, t, tn } from "../../../shared/i18n";
import { fmtDecimal } from "../format";
import { DemoRide } from "./demoRide";
import { liveReadings, onValue } from "./liveSensors";
import { Questions, type AskOptions, type Exchange } from "./questions";
import { RaceDistance, type Progress } from "./raceDistance";
import { isSpeaking } from "./speech";

export type { Exchange } from "./questions";
export type { Progress } from "./raceDistance";

/**
 * Wires everything together during a race or a ride: data source (sensors or demo), W' balance, heart rate,
 * distance (raceDistance.ts), nearby rivals held in memory, questions and answers (questions.ts).
 * A ride has no finish line: no remaining distance, the distance covered instead.
 */

/**
 * - sensors: live race. `fromRideStart`: joining a Zwift ride already under way; the target distance
 *   and the race clock count from the start of the ride (not from the click).
 * - demo: a ride played back. With `tour`, the made-up race offered to someone who has no home trainer
 *   (src/demo/demoRace.ts): it is never written to disk, not even as a race in progress. Without it, a recorded ride
 *   for the automated UI test and the README screenshots, enabled by COACH_DEMO_RIDE. The interface never offers to
 *   play back a recorded ride: that gives a rider nothing.
 */
export type RaceSource =
  | { kind: "sensors"; fromRideStart?: boolean }
  | { kind: "demo"; file: string; samples: Sample[]; speed: number; tour?: DemoRace };

export const tourSource = (tour: DemoRace): RaceSource => ({ kind: "demo", file: tour.name, samples: tour.samples, speed: 1, tour });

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

/** The alert rules look at the ride this often. */
const ALERT_TICK_MS = 500;
/** The race in progress is considered for saving this often (see AutosaveThrottle for how often it is written). */
const AUTOSAVE_TICK_MS = 1000;
/** Saves failed in a row before the rider is told: one can fail for a passing reason. */
const AUTOSAVE_FAILURES_SHOWN = 2;
/** Without a watt for this long, the rider has stopped rather than coasted a moment. */
const STOPPED_S = 30;
/** The game's own line this far past the finish already reached moves the end of the race there; closer, it is the same one. */
const FINISH_FURTHER_M = 50;

export class RaceEngine {
  readonly session: RaceSession;
  readonly readings: LiveReadings;
  /** Questions asked during the ride, latest first. */
  readonly exchanges: Exchange[];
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
  private readonly distance: RaceDistance;
  private readonly questions: Questions;
  /** The ride played back, in a demo only. */
  private readonly demo: DemoRide | undefined;
  private rivalsSnapshot: RivalsSnapshot | undefined;
  private lastBlePowerMs = 0;
  private lastSaucePowerMs = 0;
  private lastBleHrMs = 0;
  private lastBleCadenceMs = 0;
  private lastScreenPowerMs = 0;
  private lastScreen: ScreenReading | undefined;
  /** The game on screen has shown a cadence: its 0 is a rider who stopped pedalling, not a missing sensor. */
  private cadenceOnScreen = false;
  /** The game seen so far; undefined as long as there is none, with sensors only. */
  game: GameApp | undefined;
  /** The game was seen running, among the programs of this computer; and it no longer is: closed, or crashed. */
  private programSeen = false;
  private gameClosed = false;
  private lastFileRecordMs: number;
  private readonly monitor: AlertMonitor | undefined;
  private readonly autosaveThrottle = new AutosaveThrottle();
  private autosaveFailures = 0;
  private readonly clock = new RideClock();
  /** Start of the race on the wall clock, and on the ride clock: the computer's clock can be set back, the race cannot. */
  private raceStart: { ms: number; t: number };
  private stopped = false;
  /** Curves of the finished race: the clocks they are placed with are only compared while it goes on. */
  private finalTrace: RaceTrace | undefined;
  /** The road ridden so far, held once the finish is reached: the cool-down is not part of the race. */
  private stretch: RiddenStretch | undefined;
  /**
   * The end of the race, at the finish or where the rider gave it up: when (on the session's clock), whether the game
   * itself logged the finish, where the line was then known to be, and what was measured of the race until there, taken
   * when the first power after it comes in.
   */
  private end: { t: number; logged: boolean; lineM: number; race?: Pick<RaceJournal, "summary" | "trace"> } | undefined;
  /** The road saved before a restart, until the game's distance is known again. */
  private savedRoad: RiddenRoad | undefined;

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
    /** An AI phrases the answers (setting); without one, they are the text computed by the code. */
    phrased = true,
  ) {
    if (alerts) this.monitor = new AlertMonitor();
    this.session = new RaceSession(model);
    this.readings = source.kind === "sensors" ? liveReadings : new LiveReadings();
    this.startedAt = resume?.state.resume.startedAtMs ?? Date.now();
    if (source.kind === "demo") this.demo = new DemoRide(source.samples, source.speed, source.tour);
    this.distance = new RaceDistance({
      raceDistanceM,
      mode,
      live: source.kind === "sensors",
      fromRideStart: source.kind === "sensors" && source.fromRideStart === true,
      startedAt: this.startedAt,
      sauce: (nowMs) => this.selfFromSauce(nowMs),
      still: () => this.gameClosed || this.session.average(STOPPED_S) === 0,
      note: (text) => this.notes.push(text),
    });
    this.questions = new Questions({
      prepare: (question, nowMs, targetRiderId) => this.prepare(question, nowMs, targetRiderId),
      withoutRiders: (question) => withoutRiders(question, this.rivalsSnapshot, getLanguage()),
      elapsedS: () => this.elapsedS(),
      onChange,
      save: () => this.autosave("event"),
      phrased,
    });
    this.exchanges = this.questions.exchanges;
    this.resumed = resume && this.restore(resume);
    this.lastFileRecordMs = this.resumed?.lastSampleMs ?? resume?.state.resume.balanceAtMs ?? this.startedAt - 1;
    // A clock set back after the save counts as just saved, like in resumeDecision.
    this.raceStart = this.raceStartAt(Math.max(Date.now(), resume?.state.savedAtMs ?? 0));
  }

  private raceStartAt(nowMs: number): { ms: number; t: number } {
    const ms = this.distance.clockStartMs;
    return { ms, t: this.clock.now() - (nowMs - ms) / 1000 };
  }

  /**
   * Carries on a race saved before a restart: distance anchor and corrections, journal entries, the alerts' memory,
   * and the W′ balance, with the power the game recorded while the app was closed replayed into it. Seconds that
   * the game's file does not hold are a gap: the reserve is held over them, as during a sensor dropout.
   */
  private restore({ state, gap }: ResumeMessage): ResumeReport {
    const r = state.resume;
    const { journal } = state;
    this.distance.restore(r, state.savedAtMs, isGameApp(journal.game) ? journal.game : undefined);
    this.notes = [...r.notes, "Resumed after a restart."];
    if (isRaceTrace(journal.trace)) this.session.trace.restore(journal.trace);
    if (isRiddenRoad(journal.road)) this.savedRoad = journal.road;
    // Closed after the finish: the cool-down is still not part of the race.
    if (this.savedRoad && r.remainingM !== undefined && r.remainingM <= 0) {
      this.end = { t: this.clock.now(), logged: true, lineM: this.distance.lineM, race: { summary: journal.summary, ...(isRaceTrace(journal.trace) && { trace: journal.trace }) } };
    }
    this.game = isGameApp(journal.game) ? journal.game : journal.sensorsOnly ? undefined : "zwift";
    if (journal.bonked !== undefined) this.bonked = journal.bonked;
    if (journal.note) this.note = journal.note;
    // Race times count from the race clock, which starts with the game ride when it was joined under way.
    const clockStartMs = this.distance.clockStartMs;
    this.questions.restore(journal.exchanges, clockStartMs);
    for (const a of journal.alerts ?? []) {
      this.alerts.push({ at: a.atS, atMs: clockStartMs + a.atS * 1000, rule: a.rule, text: a.text, ...(a.useful !== undefined && { useful: a.useful }) });
    }
    if (this.monitor && r.alerts) this.monitor.restore(r.alerts);
    return this.restoreBalance({ state, gap });
  }

  /** Puts the W′ balance back and replays into it what the game recorded while the app was closed. */
  private restoreBalance({ state, gap }: ResumeMessage): ResumeReport {
    const r = state.resume;
    // Nothing to replay: no power before the restart (a fresh session is the truth), or a recorded ride that plays on
    // from where it stopped, on its own time.
    const nothing = (): ResumeReport => ({ fromMs: state.savedAtMs, toMs: Date.now(), filledS: 0, missingS: 0, ...("unavailable" in gap && { unavailable: gap.unavailable }) });
    if (r.session.lastT === undefined) return nothing();
    if (this.demo) {
      this.session.restore(r.session, r.session.lastT);
      this.demo.restore(r.demoT, r.demoFirstDistanceM);
      return nothing();
    }
    const nowMs = Date.now();
    const nowT = this.clock.now();
    const toT = (ms: number) => nowT - (nowMs - ms) / 1000;
    // Later than now after the clock was set back: the session would discard every sample until it catches up.
    const fromMs = Math.min(nowMs, r.balanceAtMs ?? state.savedAtMs);
    this.session.restore(r.session, toT(fromMs));
    if ("samples" in gap && r.balanceAtMs !== undefined) return fillGap(this.session, fromMs, gap.samples, nowMs, toT);
    const spanS = Math.max(0, (nowMs - fromMs) / 1000);
    return { fromMs, toMs: nowMs, filledS: 0, missingS: spanS, unavailable: "samples" in gap ? "no-game-file" : gap.unavailable };
  }

  /** The race in progress can no longer be saved (disk full, folder gone): a crash would lose what follows. */
  get unsaved(): boolean {
    return this.autosaveFailures >= AUTOSAVE_FAILURES_SHOWN;
  }

  /** The demo offered in the app, rather than a race of the rider. */
  get isTour(): boolean {
    return this.source.kind === "demo" && this.source.tour !== undefined;
  }

  /** The demo has been played to its end. */
  get tourOver(): boolean {
    return this.isTour && this.demo?.over === true;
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

  /** No game was seen so far: nothing tells the distance, the road nor the other riders. */
  get sensorsOnly(): boolean {
    return !this.game && this.source.kind === "sensors";
  }

  /** Discreet label for the active source (Zwift live, Sauce, or the game-file fallback). A game that was not seen is never named. */
  sourceLabel(): string {
    if (this.isTour) return t("Demo · made-up race");
    if (this.source.kind === "demo") return t("Demo ×{speed}", { speed: this.source.speed });
    if (!this.game) return t("Sensors only");
    const now = Date.now();
    if (this.game !== "zwift") {
      const game = GAME_NAMES[this.game];
      if (this.onScreen(now)) return t("{game} live · screen", { game });
      return this.lastScreen ? t("{game} · not read", { game }) : t("{game} live", { game });
    }
    if (now - this.lastBlePowerMs <= 5000) return t("Zwift live");
    if (now - this.lastSaucePowerMs <= 8000) return t("Zwift live · Sauce");
    const fileMs = this.distance.lastSampleMs;
    if (fileMs !== undefined && now - fileMs < 90_000) return t("Zwift live · file");
    return t("Zwift live");
  }

  /** The numbers on the game's screen, undefined when it is not read or no longer is. */
  onScreen(now: number): ScreenReading | undefined {
    return this.lastScreen && now - this.lastScreen.atMs <= SCREEN_STALE_MS ? this.lastScreen : undefined;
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
    this.distance.setRemaining(km * 1000);
    this.notes.push(`Remaining distance set to ${km} km.`);
    this.onChange();
    this.autosave("event");
  }

  start(): void {
    const autosave = setInterval(() => {
      this.followRoad();
      this.autosave("tick");
    }, AUTOSAVE_TICK_MS);
    this.stops.push(() => clearInterval(autosave));
    this.autosave("tick");
    if (this.monitor) {
      const id = setInterval(() => this.checkAlerts(), ALERT_TICK_MS);
      this.stops.push(() => clearInterval(id));
    }
    this.stops.push(window.coach.onCoachDelta(({ requestId, text }) => this.questions.onDelta(requestId, text)));
    if (this.demo) this.stops.push(this.demo.play((sample) => this.onDemoSample(sample), this.onChange));
    else this.followRide();
  }

  /** Listens to the sensors, the game's file, Sauce and the course. */
  private followRide(): void {
    this.stops.push(
      onValue((metric, value, t) => {
        // A sensor that only sends impossible values does not keep the other sources out.
        if (!inRange(metric, value)) return;
        if (metric === "power") {
          this.lastBlePowerMs = Date.now();
          this.addPower(value, this.clock.at(t));
        } else if (metric === "hr") {
          this.lastBleHrMs = Date.now();
          this.session.addHr(value, this.clock.at(t));
        } else this.lastBleCadenceMs = Date.now();
      }),
    );
    this.stops.push(window.coach.onGameProgress((m) => this.onGame(m.progress)));
    this.stops.push(window.coach.onScreenReading((r) => this.onScreenReading(r)));
    this.stops.push(window.coach.onScreenStatus(({ game }) => this.onFollowedGame(game)));
    void window.coach.screenStatus().then(
      ({ game, reading }) => {
        this.onFollowedGame(game);
        if (reading) this.onScreenReading(reading);
      },
      () => undefined,
    );
    this.stops.push(window.coach.onRivals((snap) => this.onRivals(snap)));
    this.stops.push(window.coach.onCourse((c) => (this.distance.course = c)));
    void window.coach.getLiveGame().then(
      ({ game, rivals, route, course }) => {
        if (game?.progress) this.onGame(game.progress);
        if (rivals) this.onRivals(rivals);
        if (course) this.distance.course ??= course;
        // A ride open in Zwift, not pedalled yet: the log tells it, as on the start screen.
        if (route?.riding && Date.now() - route.logMtimeMs < ZWIFT_LOG_FRESH_MS) this.seenInZwift();
      },
      () => undefined,
    );
  }

  stop(): void {
    if (!this.stopped) {
      this.finalTrace = this.trace();
      this.followRoad();
    }
    this.stopped = true;
    this.stops.forEach((s) => s());
    this.stops = [];
    // Privacy: clear rival data from memory right away.
    this.rivalsSnapshot = undefined;
    // The next race may be ridden in another game, where nothing read on this one's screen is lost.
    this.readings.clearOnScreen();
    this.questions.clearPending();
  }

  private onRivals(snap: RivalsSnapshot) {
    // Sauce only knows Zwift: left running, it says nothing of a race ridden in the game on screen.
    if (this.lastScreen || this.distance.outOfZwift) return;
    this.rivalsSnapshot = snap;
    const self = snap.self;
    // Sauce also answers when nobody is in Zwift: an empty list says nothing.
    if (self || snap.nearby.length > 0) this.seenInZwift();
    if (!self) return;
    const now = Date.now();
    // Automatic fallback: if no Bluetooth sensor has sent power for 5 s, read it from Sauce.
    if (now - this.lastBlePowerMs > 5000 && self.powerW !== undefined) {
      this.lastSaucePowerMs = now;
      this.readings.set("power", self.powerW, now);
      // Same clock as the Bluetooth sensors (liveSensors); otherwise the session discards their readings.
      this.addPower(self.powerW, this.clock.now());
      if (self.hr !== undefined && now - this.lastBleHrMs > 5000) {
        this.readings.set("hr", self.hr, now);
        this.session.addHr(self.hr, this.clock.now());
      }
      if (self.cadence !== undefined) this.readings.set("cadence", self.cadence, now);
    }
  }

  /** From the list of programs: undefined once every game is closed. */
  private onFollowedGame(game: GameApp | undefined): void {
    this.distance.follow(game, Date.now());
    if (this.distance.outOfZwift) this.rivalsSnapshot = undefined;
    this.onRunningGame(game);
  }

  /** A game closed before the rider ends the race is still the one it was ridden in; so is one read on screen while another opens. */
  private onRunningGame(game: GameApp | undefined): void {
    // Only a game seen among the running programs can be said closed: the list can be refused, or miss a name.
    this.programSeen ||= game !== undefined;
    this.gameClosed = game === undefined && this.programSeen;
    if (game) this.nameGame(game);
  }

  /** Its ride file, its log or Sauce tells Zwift too: the list of programs can be refused, or Sauce run on another computer. */
  private seenInZwift(): void {
    if (!this.game) this.nameGame("zwift");
  }

  private nameGame(game: GameApp): void {
    if (this.lastScreen || game === this.game) return;
    this.game = game;
    this.onChange();
  }

  private onGame(p: GameProgress | undefined) {
    const now = Date.now();
    if (!p) return;
    // Nobody rides in Zwift: left open, it does not take over from the game on screen, even while its distance is not read.
    if (this.lastScreen && (p.estimated || !(p.speedKmh > 0))) return;
    if (!this.distance.onGame(p, now)) return;
    // The rider went on in Zwift after another game: its numbers on screen are over.
    if (this.lastScreen) {
      this.lastScreen = undefined;
      this.game = "zwift";
    }
    this.seenInZwift();
    this.addFilePower(p, now);
  }

  /**
   * Numbers read on the game's screen: its distance and speed, and what no sensor sends. Bluetooth sensors stay the
   * source of the reserve, since they send every change; the race window shows the game's numbers (see onScreen).
   */
  private onScreenReading(r: ScreenReading): void {
    if (this.stopped) return;
    this.lastScreen = r;
    this.rivalsSnapshot = undefined;
    this.game = r.game;
    if (r.distanceM !== undefined) {
      this.distance.onGame({
        distanceM: r.distanceM,
        speedKmh: r.speedKmh ?? r.trendSpeedKmh ?? 0,
        trendSpeedKmh: r.trendSpeedKmh ?? r.speedKmh ?? 0,
        lastSampleMs: r.atMs,
        screen: true,
        game: r.game,
        ...(r.rideStartMs !== undefined && { rideStartMs: r.rideStartMs }),
      }, Date.now());
    }
    const t = this.clock.now() - Math.max(0, Date.now() - r.atMs) / 1000;
    if (r.powerW !== undefined && r.atMs - this.lastBlePowerMs > 5000) {
      this.lastScreenPowerMs = r.atMs;
      this.readings.setOnScreen("power", r.powerW, r.atMs);
      this.addPower(r.powerW, t, true);
    }
    if (r.cadence) this.cadenceOnScreen = true;
    if (r.cadence !== undefined && this.cadenceOnScreen && r.atMs - this.lastBleCadenceMs > 5000) this.readings.setOnScreen("cadence", r.cadence, r.atMs);
    // 0: the game has no heart rate sensor, or has lost it.
    if (r.hr === 0) this.readings.lostInGame("hr");
    else if (r.hr !== undefined && r.atMs - this.lastBleHrMs > 5000) {
      this.readings.setOnScreen("hr", r.hr, r.atMs);
      this.session.addHr(r.hr, t);
    }
  }

  /** Power and heart rate from the game's file, when neither Bluetooth nor Sauce gives them. */
  private addFilePower(p: GameProgress, now: number): void {
    if (now - this.lastBlePowerMs <= 5000 || now - this.lastSaucePowerMs <= 8000 || now - this.lastScreenPowerMs <= 8000) return;

    const atMs = p.fileSampleMs ?? p.lastSampleMs;
    if (now - atMs >= MAX_FILE_LAG_S * 1000) return;
    const after = Math.max(this.lastFileRecordMs, this.lastBlePowerMs, this.lastSaucePowerMs);
    // A cached distance tick at startup may have only the last record.
    const file = fileReadings(p, now);
    const records = p.fileRecords ?? (file ? [{ atMs, power: file.powerW, hr: file.hr }] : []);
    const nowT = this.clock.now();
    for (const s of recordedPower(records, after, now + 1000)) {
      // FIT timestamps have second precision. Keep the original time for deduplication even when clamped.
      if (s.atMs <= this.lastFileRecordMs) continue;
      this.lastFileRecordMs = s.atMs;
      const ms = Math.min(s.atMs, now);
      const t = nowT - (now - ms) / 1000;
      const fileUntilMs = ms + MAX_FILE_LAG_S * 1000;
      this.addPower(s.power, t);
      this.readings.set("power", s.power, ms, fileUntilMs);
      if (s.hr !== undefined && now - this.lastBleHrMs > 5000 && s.atMs > this.lastBleHrMs) {
        this.session.addHr(s.hr, t);
        this.readings.set("hr", s.hr, ms, fileUntilMs);
      }
      if (s.atMs === atMs && p.lastCadence !== undefined) this.readings.set("cadence", p.lastCadence, ms, fileUntilMs);
    }
  }

  /** Power read from the game's file comes up to 40 s late: only a sample from after its end closes the race. */
  private addPower(watts: number, t: number, onScreen = false): void {
    if (this.end && t > this.end.t) this.end.race ??= this.measures();
    this.session.addPower(watts, t, onScreen);
  }

  private onDemoSample(s: Sample) {
    const now = Date.now();
    this.readings.set("power", s.power, now);
    if (s.hr !== undefined) this.readings.set("hr", s.hr, now);
    if (s.cadence !== undefined) this.readings.set("cadence", s.cadence, now);
    this.addPower(s.power, s.t);
    if (s.hr !== undefined) this.session.addHr(s.hr, s.t);
    this.rivalsSnapshot = simulateReplayRivals(s, now);
    this.demo?.add(s);
  }

  /** Remaining distance and speed, or undefined when unknown (always in a ride, which has no finish). */
  progress(): Progress | undefined {
    if (!this.demo) return this.distance.progress();
    return this.mode === "ride" ? undefined : this.demo.progress(this.raceDistanceM);
  }

  private selfFromSauce(now: number): RivalsSnapshot["self"] {
    if (!this.rivalsSnapshot || now - this.rivalsSnapshot.updatedAtMs >= 15_000) return undefined;
    const { self, updatedAtMs } = this.rivalsSnapshot;
    if (self?.remainingM === undefined) return self;
    // While Sauce is silent, the distance to go moves on: it would stand still, then jump once Sauce is given up.
    const riddenM = ((self.speedKmh ?? 0) / 3.6) * (Math.max(0, now - updatedAtMs) / 1000);
    return { ...self, remainingM: Math.max(0, self.remainingM - riddenM) };
  }

  /** Recent in-game speed (km/h; last ~16 s live, 30 s in the demo), undefined when the source is too old. */
  liveSpeedKmh(): number | undefined {
    return (this.demo ?? this.distance).liveSpeedKmh();
  }

  /** Distance covered since the start (m), or undefined when the game's distance is unknown or too old. */
  doneM(): number | undefined {
    return (this.demo ?? this.distance).doneM();
  }

  /** The route profile and the rider's place on it, undefined when unknown. */
  courseContext(): CourseContext | undefined {
    return (this.demo ?? this.distance).courseContext();
  }

  private followRoad(): void {
    const progress = this.progress();
    const t = this.demo ? this.elapsedS() : this.clock.now();
    const logged = progress?.finished === true;
    // Given up before the finish: out of the game's ride, or with the game closed on it. Until the rider begins another ride.
    const left = this.distance.rideOver || (this.gameClosed && this.distance.lastSampleMs !== undefined);
    // The distance to go can fall silent after the finish: the race is still over.
    const over = progress ? progress.remainingM <= 0 || left : this.end !== undefined;
    if (over && this.end) {
      // The distance typed can fall short of the line where the game then puts the finish: the race goes on to it.
      const further = logged && !this.end.logged && this.distance.lineM > this.end.lineM + FINISH_FURTHER_M;
      this.end.logged ||= logged;
      if (!further) {
        if (this.stretch) this.stretch = completeStretch(this.stretch, this.distance.ridden());
        return;
      }
    }
    this.end = over ? { t, logged, lineM: this.distance.lineM } : undefined;
    const doneM = this.demo?.doneM();
    const stretch = this.demo ? doneM !== undefined && { distanceM: doneM } : this.distance.ridden();
    if (stretch) this.stretch = stretch;
  }

  /** Elapsed race time, in seconds (file time in the demo). */
  elapsedS(): number {
    if (this.demo) return this.demo.t ?? 0;
    // Joining a ride under way, its start is only known once the game's file is read.
    if (this.raceStart.ms !== this.distance.clockStartMs) this.raceStart = this.raceStartAt(Date.now());
    return this.clock.now() - this.raceStart.t;
  }

  /**
   * Lets the alert rules look at the ride. They read the same live facts as a question (a lost signal has no value),
   * and stay silent while the coach speaks, the rider asks or records, or an answer has just come. After "stop riding
   * now", they stay silent until the rider asks again: "you can hold 350 W" would take its place, aloud and on screen.
   */
  private checkAlerts(): void {
    // Past the finish line of the demo, the made-up rider has no more signal to lose.
    if (!this.monitor || (this.isTour && this.progress()?.finished)) return;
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
    const { pending, toldToStop, lastAnswerMs } = this.questions;
    const progress = this.progress();
    const speedKmh = this.liveSpeedKmh();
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
        ...(power.lastRaw !== undefined && { lastPowerW: power.lastRaw }),
        onScreen: { power: power.onScreen, hr: hr.onScreen },
        ...(this.rider && { rider: this.rider }),
        ...(progress && { progress }),
        ...(this.end && { over: true }),
        ...(speedKmh !== undefined && { speedKmh }),
        ...(course && { course }),
      },
      {
        busy: pending || toldToStop || this.listening || isSpeaking(),
        ...(lastAnswerMs !== undefined && { lastAnswerS: lastAnswerMs / 1000 }),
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
   * on the next one, and the race window says so when it keeps failing. The demo is never saved.
   */
  private autosave(reason: AutosaveReason): void {
    if (this.stopped || this.isTour || !this.autosaveThrottle.due(Date.now(), reason)) return;
    try {
      void window.coach.autosaveRace(this.inProgress()).then(() => this.autosaved(true), () => this.autosaved(false));
    } catch {
      // The race goes on without its autosave rather than stop on it.
      this.autosaved(false);
    }
  }

  private autosaved(ok: boolean): void {
    if (this.stopped) return;
    const before = this.unsaved;
    this.autosaveFailures = ok ? 0 : this.autosaveFailures + 1;
    if (this.unsaved !== before) this.onChange();
  }

  /** The race as saved while it goes on: its journal so far and what the engine needs to carry it on. */
  inProgress(nowMs = Date.now()): RaceInProgress {
    const session = this.session.snapshot();
    const finishLine = this.distance.finishSnapshot();
    const progress = this.progress();
    // A distance typed that no speed moves on would be offered as the distance to go when the race is resumed.
    const remainingM = progress?.still ? undefined : progress?.remainingM;
    const doneM = this.doneM();
    const demo = this.source.kind === "demo" ? this.source : undefined;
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
        ...(!demo && session.lastT !== undefined && { balanceAtMs: Math.round(nowMs - (this.clock.now() - session.lastT) * 1000) }),
        ...this.demo?.snapshot(),
        ...this.distance.anchorSnapshot(),
        finishLine,
        correctionM: finishLine.appliedM,
        ...(remainingM !== undefined && { remainingM }),
        ...(doneM !== undefined && { doneM }),
        ...(this.monitor && { alerts: this.monitor.snapshot() }),
        notes: [...this.notes],
      },
    };
  }

  /** The curves of the race, on the race clock like the advice. */
  private trace(): RaceTrace | undefined {
    if (this.stopped) return this.finalTrace;
    const { startT } = this.session;
    if (startT === undefined) return undefined;
    // The demo's session and race clocks are both the file's time; live, the session runs on the ride clock.
    const startS = this.demo ? startT : this.elapsedS() - (this.clock.now() - startT);
    return this.session.trace.snapshot(startS, this.model.cp);
  }

  /** The race as measured so far. */
  private measures(): Pick<RaceJournal, "summary" | "trace"> {
    const trace = this.trace();
    return { summary: roundSummary(this.session.summary()), ...(trace && { trace }) };
  }

  /** Journal saved on the computer: summary, advice and curves. */
  journal(): RaceJournal {
    const { summary, trace } = this.end?.race ?? this.measures();
    const road = this.stretch ? riddenRoad(this.stretch) : this.savedRoad;
    const timeS = this.roadTimeS(trace, summary.durationS);
    return {
      date: new Date(this.startedAt).toISOString(),
      source: this.source.kind === "demo" ? `replay ${this.source.file}` : "sensors",
      raceDistanceM: this.raceDistanceM,
      ...(this.game && this.game !== "zwift" && { game: this.game }),
      ...(this.sensorsOnly && { sensorsOnly: true }),
      ...(this.mode === "ride" && { mode: "ride" as const }),
      summary,
      ...(this.bonked !== undefined && { bonked: this.bonked }),
      ...(this.note && { note: this.note }),
      exchanges: this.questions.journal(),
      ...(this.alerts.length > 0 && {
        alerts: this.alerts.map((a) => ({
          atS: Math.round(a.at),
          rule: a.rule,
          text: a.text,
          ...(a.useful !== undefined && { useful: a.useful }),
        })),
      }),
      ...(trace && { trace }),
      ...(road && { road: { ...road, ...(timeS !== undefined && { timeS }) } }),
    };
  }

  /**
   * Joined under way, or a little after its start, a ride keeps the distance ridden before its power was read: this is
   * its time over all of that distance. Undefined when everything was measured.
   */
  private roadTimeS(trace: RaceTrace | undefined, measuredS: number): number | undefined {
    const sinceMs = this.stretch?.sinceMs;
    if (!trace || sinceMs === undefined) return undefined;
    const missedS = trace.startS - (sinceMs - this.distance.clockStartMs) / 1000;
    return missedS > 0 ? Math.round(missedS + measuredS) : undefined;
  }

  ask(question: string, options?: AskOptions): Promise<Exchange> {
    return this.questions.ask(question, options);
  }

  /** The facts of an answer, from everything known of the ride right now. */
  private prepare(question: string, now: number, targetRiderId: string | undefined): Prepared {
    const context: AnswerContext = {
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
      gradePct: (this.demo ?? this.distance).gradePct(),
      progress: this.progress(),
      course: this.courseContext(),
      rivals: this.rivalsSnapshot,
      ...(this.game && this.game !== "zwift" && { otherGame: GAME_NAMES[this.game] }),
      sensorsOnly: this.sensorsOnly,
      targetRiderId,
      nowMs: now,
      defaultDeltaW: this.attackDeltaW,
      language: getLanguage(),
    };
    return prepareAnswer(question, context);
  }
}

function roundSummary(s: RaceJournal["summary"]): RaceJournal["summary"] {
  return {
    durationS: Math.round(s.durationS),
    avgPower: s.avgPower === undefined ? undefined : Math.round(s.avgPower),
    minBalancePercent: Math.round(s.minBalancePercent),
    gapS: Math.round(s.gapS),
  };
}
