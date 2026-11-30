import { prepareAnswer } from "../../../../src/coach/answer";
import type { Verdict } from "../../../../src/coach/decide";
import type { CriticalPowerModel } from "../../../../src/engine/criticalPower";
import { RaceSession } from "../../../../src/live/session";
import { averageSpeed, estimateRemaining, type GameProgress } from "../../../../src/race/gameProgress";
import { LiveReadings } from "../../../../src/sensors/liveReadings";
import { ReplaySource } from "../../../../src/adapters/replay";
import type { Sample } from "../../../../src/types";
import type { RaceJournal } from "../../../shared/api";
import { liveReadings, onPower } from "./liveSensors";

/**
 * Relie tout pendant une course : source de donnees (capteurs ou rejeu), reserve W',
 * distance restante, questions et reponses. Aucune logique d'affichage ici.
 */

export type RaceSource = { kind: "sensors" } | { kind: "replay"; file: string; samples: Sample[]; speed: number };

export interface Exchange {
  /** Instant de la question en temps de course (s). */
  at: number;
  /** Heure reelle de la question (ms) : sert a dire si la reponse est encore d'actualite. */
  atMs: number;
  /** Avis de l'utilisateur apres la course. */
  useful?: boolean;
  question: string;
  /** Texte calcule par le code, affiche tout de suite. */
  quickText: string;
  verdict?: Verdict;
  refused?: boolean;
  /** Phrase du coach (Haiku), quand elle arrive. */
  text?: string;
  error?: string;
  /** Delai entre la question et la reponse finale, en millisecondes. */
  ms?: number;
}

export interface Progress {
  remainingM: number;
  /** Vitesse moyenne sur 5 min : sert a estimer le temps restant. */
  speedKmh: number;
  /** Retard de la source de distance, en secondes (fichier du jeu). */
  lagS: number;
}

export class RaceEngine {
  readonly session: RaceSession;
  readonly readings: LiveReadings;
  readonly exchanges: Exchange[] = [];
  readonly startedAt = Date.now();
  replayDone = false;
  notes: string[] = [];

  private stops: (() => void)[] = [];
  private game: GameProgress | undefined;
  private startDistanceM: number | undefined;
  private replayRecent: Sample[] = [];
  private replayLast: Sample | undefined;
  private replayFirstDistance: number | undefined;

  constructor(
    readonly model: CriticalPowerModel,
    readonly raceDistanceM: number,
    readonly source: RaceSource,
    private readonly onChange: () => void,
    /** Ecart pour "je peux attaquer ?" sans chiffre (reglage). */
    private readonly attackDeltaW?: number,
  ) {
    this.session = new RaceSession(model);
    this.readings = source.kind === "sensors" ? liveReadings : new LiveReadings();
  }

  start(): void {
    if (this.source.kind === "sensors") {
      this.stops.push(onPower((p, t) => this.session.addPower(p, t)));
      this.stops.push(window.coach.onGameProgress((m) => this.onGame(m.progress)));
    } else {
      const replay = new ReplaySource(this.source.samples, this.source.speed);
      this.stops.push(() => replay.stop());
      void replay.start((s) => this.onReplaySample(s)).then(() => {
        this.replayDone = true;
        this.onChange();
      });
    }
  }

  stop(): void {
    this.stops.forEach((s) => s());
    this.stops = [];
  }

  private onGame(p: GameProgress | undefined) {
    if (!p) return;
    const lagS = (Date.now() - p.lastSampleMs) / 1000;
    if (this.startDistanceM === undefined && lagS < 90) {
      // Premiere lecture fraiche du fichier : on fixe le depart a la distance du jeu a cet instant.
      this.startDistanceM = p.distanceM + (p.speedKmh / 3.6) * lagS;
      this.notes.push("Départ calé sur le compteur Zwift.");
    }
    this.game = p;
  }

  private onReplaySample(s: Sample) {
    const now = Date.now();
    this.readings.set("power", s.power, now);
    if (s.hr !== undefined) this.readings.set("hr", s.hr, now);
    if (s.cadence !== undefined) this.readings.set("cadence", s.cadence, now);
    this.session.addPower(s.power, s.t);
    if (s.distanceM !== undefined) {
      this.replayFirstDistance ??= s.distanceM;
      this.replayRecent.push(s);
      while (this.replayRecent.length > 0 && (this.replayRecent[0] as Sample).t < s.t - 300) this.replayRecent.shift();
    }
    this.replayLast = s;
  }

  /** Distance restante et vitesse, ou undefined si on ne sait pas. */
  progress(): Progress | undefined {
    if (this.source.kind === "replay") {
      const last = this.replayRecent[this.replayRecent.length - 1];
      if (!last || last.distanceM === undefined) return undefined;
      const speedKmh = averageSpeed(this.replayRecent, 300);
      const covered = last.distanceM - (this.replayFirstDistance ?? 0);
      return { remainingM: Math.max(0, this.raceDistanceM - covered), speedKmh, lagS: 0 };
    }
    if (!this.game || this.startDistanceM === undefined) return undefined;
    const r = estimateRemaining(this.raceDistanceM, this.startDistanceM, this.game, Date.now());
    return r && { remainingM: r.remainingM, speedKmh: this.game.trendSpeedKmh, lagS: r.lagS };
  }

  /** Temps de course ecoule, en secondes (temps du fichier en rejeu). */
  elapsedS(): number {
    if (this.source.kind === "replay") return this.replayLast?.t ?? 0;
    return (Date.now() - this.startedAt) / 1000;
  }

  /** Journal a enregistrer sur l'ordinateur (resume + questions, aucune serie de mesures). */
  journal(): RaceJournal {
    return {
      date: new Date(this.startedAt).toISOString(),
      source: this.source.kind === "replay" ? `rejeu ${this.source.file}` : "capteurs",
      raceDistanceM: this.raceDistanceM,
      summary: roundSummary(this.session.summary()),
      exchanges: [...this.exchanges].reverse().map((e) => ({
        atS: Math.round(e.at),
        question: e.question,
        quickText: e.quickText,
        ...(e.text !== undefined && { text: e.text }),
        ...(e.verdict !== undefined && { verdict: e.verdict }),
        ...(e.refused !== undefined && { refused: e.refused }),
        ...(e.ms !== undefined && { ms: Math.round(e.ms) }),
        ...(e.useful !== undefined && { useful: e.useful }),
      })),
    };
  }

  async ask(question: string): Promise<Exchange> {
    const t0 = performance.now();
    const prepared = prepareAnswer(question, {
      model: this.model,
      power: this.readings.get("power", Date.now()),
      balanceJ: this.session.balanceJ,
      avg30s: this.session.average(30),
      avg5min: this.session.average(300),
      progress: this.progress(),
      defaultDeltaW: this.attackDeltaW,
    });
    const ex: Exchange = { at: this.elapsedS(), atMs: Date.now(), question, quickText: prepared.kind === "ready" ? prepared.quickText : prepared.text };
    this.exchanges.unshift(ex);
    if (prepared.kind === "refuse") {
      ex.refused = true;
      ex.ms = performance.now() - t0;
      this.onChange();
      return ex;
    }
    if (prepared.request.kind === "attack") ex.verdict = prepared.request.facts.verdict;
    this.onChange();
    try {
      const r = await window.coach.phrase(prepared.request);
      if (r.text) ex.text = r.text;
      else ex.error = r.error ?? "Pas de réponse du serveur";
    } catch (e) {
      ex.error = e instanceof Error ? e.message : String(e);
    }
    ex.ms = performance.now() - t0;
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
