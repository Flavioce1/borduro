import { ReplaySource } from "../../../../src/adapters/replay";
import type { CourseContext } from "../../../../src/coach/ahead";
import { AlertMonitor } from "../../../../src/coach/alerts";
import { prepareAnswer } from "../../../../src/coach/answer";
import type { Verdict } from "../../../../src/coach/decide";
import { buildLiveFacts } from "../../../../src/coach/live";
import type { RiderFacts } from "../../../../src/coach/rider";
import type { CriticalPowerModel } from "../../../../src/engine/criticalPower";
import { RaceSession } from "../../../../src/live/session";
import { averageSpeed, estimateRemaining, fileReadings, MAX_FILE_LAG_S, type GameProgress } from "../../../../src/race/gameProgress";
import { FinishLine, type FinishLineState } from "../../../../src/race/routeFinish";
import { clusterRivals } from "../../../../src/rivals/groups";
import { simulateReplayRivals } from "../../../../src/rivals/simulateReplay";
import type { RivalsSnapshot } from "../../../../src/rivals/types";
import { LiveReadings } from "../../../../src/sensors/liveReadings";
import type { Sample } from "../../../../src/types";
import type { CourseMessage, RaceJournal, RideMode } from "../../../shared/api";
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
}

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
  readonly startedAt = Date.now();
  bonked?: boolean;
  note?: string;
  notes: string[] = [];

  private stops: (() => void)[] = [];
  private game: GameProgress | undefined;
  private startDistanceM: number | undefined;
  private manualRemainingM: number | undefined;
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
  private pendingStreams = new Map<string, Exchange>();
  private reqCounter = 0;
  private readonly monitor: AlertMonitor | undefined;
  /** When the last answer to a question arrived (ms): alerts let it sink in. */
  private lastAnswerMs: number | undefined;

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
  ) {
    if (alerts) this.monitor = new AlertMonitor();
    if (source.kind === "sensors" && source.fromRideStart) this.startDistanceM = 0;
    this.session = new RaceSession(model);
    this.readings = source.kind === "sensors" ? liveReadings : new LiveReadings();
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
    const fileLagS = this.game ? Math.max(0, (Date.now() - this.game.lastSampleMs) / 1000) : Infinity;
    // Zwift file too old: anchoring to it would give an unusable distance ("—"). Keep the typed value as is.
    if (this.source.kind === "sensors" && this.game && fileLagS <= MAX_FILE_LAG_S) {
      const lagS = fileLagS;
      const currentM = this.game.distanceM + (this.game.speedKmh / 3.6) * lagS;
      this.startDistanceM = currentM - (this.raceDistanceM + correctionM - remainingM);
      this.manualRemainingM = undefined;
    } else {
      this.manualRemainingM = remainingM;
    }
    this.notes.push(`Remaining distance set to ${km} km.`);
    this.onChange();
  }

  start(): void {
    if (this.monitor) {
      const id = setInterval(() => this.checkAlerts(), ALERT_TICK_MS);
      this.stops.push(() => clearInterval(id));
    }
    this.stops.push(
      window.coach.onCoachDelta(({ requestId, text }) => {
        const target = this.pendingStreams.get(requestId);
        if (!target) return;
        target.text = text;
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
      const demo = new ReplaySource(this.source.samples, this.source.speed);
      this.stops.push(() => demo.stop());
      void demo.start((s) => this.onDemoSample(s));
    }
  }

  stop(): void {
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
    if (!p) return;
    const now = Date.now();
    const lagS = (now - p.lastSampleMs) / 1000;
    if (this.startDistanceM === undefined && lagS < 90) {
      const currentM = p.distanceM + (p.speedKmh / 3.6) * lagS;
      if (this.manualRemainingM !== undefined) {
        this.startDistanceM = currentM - (this.raceDistanceM - this.manualRemainingM);
        this.manualRemainingM = undefined;
      } else {
        this.startDistanceM = currentM;
      }
      this.notes.push("Start aligned with the Zwift odometer.");
    }
    this.game = p;
    // Last resort: if neither Bluetooth nor Sauce provides power, read the latest value from the FIT file being recorded.
    const file = fileReadings(p, now);
    if (file && now - this.lastBlePowerMs > 5000 && now - this.lastSaucePowerMs > 8000) {
      this.readings.set("power", file.powerW, now);
      this.session.addPower(file.powerW, performance.now() / 1000);
      if (file.hr !== undefined && now - this.lastBleHrMs > 5000) {
        this.readings.set("hr", file.hr, now);
        this.session.addHr(file.hr, performance.now() / 1000);
      }
      if (file.cadence !== undefined) this.readings.set("cadence", file.cadence, now);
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
    const self = this.rivalsSnapshot && now - this.rivalsSnapshot.updatedAtMs < 15_000 ? this.rivalsSnapshot.self : undefined;
    if (self?.remainingM !== undefined && this.manualRemainingM === undefined) {
      const speedKmh = self.speedKmh ?? this.game?.trendSpeedKmh ?? 0;
      return { remainingM: self.remainingM, speedKmh, lagS: 0 };
    }
    if (this.game && this.startDistanceM !== undefined) {
      const finish = this.finishState(now);
      const r = estimateRemaining(Math.max(1, this.raceDistanceM + finish.correctionM), this.startDistanceM, this.game, now);
      if (finish.finished) return { remainingM: 0, speedKmh: this.game.trendSpeedKmh, lagS: r?.lagS ?? 0, finished: true };
      if (r) {
        return { remainingM: r.remainingM, speedKmh: this.game.trendSpeedKmh, lagS: r.lagS, ...(this.game.estimated && { estimated: true }) };
      }
    }
    if (this.manualRemainingM !== undefined) {
      return { remainingM: this.manualRemainingM, speedKmh: self?.speedKmh ?? this.game?.trendSpeedKmh ?? 0, lagS: 0 };
    }
    return undefined;
  }

  /**
   * The finish as the game's log places it, for a race on the route being ridden: a correction of the race distance
   * and whether the game logged the finish. Nothing before the start is aligned with the ride file, or when the
   * course comes from another ride.
   */
  private finishState(now = Date.now()): FinishLineState {
    const c = this.course;
    const g = this.game;
    if (this.mode === "ride" || this.source.kind === "demo" || this.startDistanceM === undefined) return { correctionM: 0, finished: false };
    if (!c?.finish || !g || c.rideStartMs === undefined || c.rideStartMs !== g.rideStartMs) return { correctionM: 0, finished: false };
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
    if (this.source.kind === "demo") return this.demoLast?.t ?? 0;
    const rideStartMs = this.source.fromRideStart ? this.game?.rideStartMs : undefined;
    return (Date.now() - (rideStartMs ?? this.startedAt)) / 1000;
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
    const pending = this.exchanges[0] !== undefined && this.exchanges[0].ms === undefined;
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
    const prepared = prepareAnswer(question, {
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
    const ex: Exchange = {
      at: this.elapsedS(),
      atMs: now,
      question,
      quickText: prepared.kind === "ready" ? prepared.quickText : prepared.text,
      ...(options?.transcribeMs !== undefined && { transcribeMs: options.transcribeMs }),
    };
    this.exchanges.unshift(ex);
    if (prepared.kind === "refuse") {
      ex.refused = true;
      ex.ms = performance.now() - t0 + (options?.transcribeMs ?? 0);
      this.lastAnswerMs = Date.now();
      this.onChange();
      return ex;
    }
    const kind = prepared.request.kind;
    if (kind === "attack" || kind === "hold" || kind === "zone") ex.verdict = prepared.request.facts.verdict;
    else if (prepared.request.kind === "bridge") {
      const v = prepared.request.facts.verdict;
      ex.verdict = v === "bridge" ? "go" : v === "wait" ? "partial" : "no";
    }
    this.onChange();
    const requestId = `req-${++this.reqCounter}`;
    this.pendingStreams.set(requestId, ex);
    try {
      const r = await window.coach.phrase(prepared.request, requestId);
      if (r.text) ex.text = r.text;
      else ex.error = r.error ?? "No response from the server";
    } catch (e) {
      ex.error = e instanceof Error ? e.message : String(e);
    } finally {
      this.pendingStreams.delete(requestId);
    }
    ex.ms = performance.now() - t0 + (options?.transcribeMs ?? 0);
    this.lastAnswerMs = Date.now();
    this.onChange();
    return ex;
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
