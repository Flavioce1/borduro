import type { CriticalPowerModel } from "../engine/criticalPower";
import type { Reading } from "../sensors/liveReadings";
import { decide, type CoachFacts } from "./decide";
import { parseQuestion } from "./questions";
import type { CoachRequest } from "./request";
import { buildStatusFacts, type StatusFacts } from "./status";

/** Ecart de puissance par defaut quand la question ne precise rien ("je peux attaquer ?"). */
export const DEFAULT_ATTACK_DELTA_W = 100;

export interface AnswerContext {
  model: CriticalPowerModel;
  power: Reading;
  balanceJ: number;
  avg30s?: number;
  avg5min?: number;
  /** Ecart pour "je peux attaquer ?" sans chiffre (reglage). Par defaut DEFAULT_ATTACK_DELTA_W. */
  defaultDeltaW?: number;
  /** Progression de course connue (fichier du jeu ou rejeu). */
  progress?: { remainingM: number; speedKmh: number };
}

export type Prepared =
  | { kind: "refuse"; text: string }
  | { kind: "ready"; request: CoachRequest; quickText: string };

const fmtDuration = (s: number) => {
  const t = Math.round(s);
  const m = Math.floor(t / 60);
  return m > 0 ? `${m} min ${t % 60} s` : `${t} s`;
};

/**
 * Prepare la reponse : comprend la question, verifie les donnees, calcule les faits.
 * Renvoie soit un refus explique, soit une requete pour le modele + un texte immediat
 * (affiche tout de suite, et garde si le serveur ne repond pas).
 */
export function prepareAnswer(question: string, ctx: AnswerContext): Prepared {
  const q = parseQuestion(question);
  if (q.intent === "unknown") {
    return { kind: "refuse", text: "Je réponds à « je peux attaquer ? » et « comment je suis ? »." };
  }
  if (ctx.power.status !== "ok" || ctx.power.value === undefined) {
    return { kind: "refuse", text: `Pas de réponse : puissance ${describe(ctx.power)}.` };
  }

  const remainingM = q.remainingKm !== undefined ? q.remainingKm * 1000 : ctx.progress?.remainingM;
  const speedKmh = ctx.progress?.speedKmh;
  const remainingS =
    remainingM !== undefined && speedKmh !== undefined && speedKmh > 0 ? remainingM / (speedKmh / 3.6) : undefined;

  if (q.intent === "status") {
    const facts = buildStatusFacts({ ...ctx, remainingS });
    return { kind: "ready", request: { kind: "status", facts }, quickText: statusText(facts) };
  }

  if (remainingM === undefined || remainingM <= 0) {
    return { kind: "refuse", text: "Pas de réponse : distance restante inconnue. Dis par exemple « il reste 5 km »." };
  }
  if (speedKmh === undefined || !(speedKmh > 0)) {
    return { kind: "refuse", text: "Pas de réponse : vitesse dans le jeu inconnue." };
  }
  const base = ctx.avg30s ?? ctx.power.value;
  const targetPower = Math.round(q.targetPower ?? base + (q.deltaPower ?? ctx.defaultDeltaW ?? DEFAULT_ATTACK_DELTA_W));
  const facts = decide(
    ctx.model,
    { powerNow: ctx.power.value, speedKmh, distanceRemainingM: remainingM, balanceJ: ctx.balanceJ },
    targetPower,
  );
  facts.balancePercent = Math.round(facts.balancePercent);
  facts.attackSeconds = Math.round(facts.attackSeconds);
  return { kind: "ready", request: { kind: "attack", facts }, quickText: attackText(facts) };
}

function describe(r: Reading): string {
  if (r.status === "missing") return "aucune mesure";
  if (r.status === "stale") return `perdue depuis ${fmtDuration((r.ageMs ?? 0) / 1000)}`;
  return `aberrante (${Math.round(r.lastRaw ?? 0)} W)`;
}

/** Texte immediat, ecrit par le code, decision en premier. */
export function attackText(f: CoachFacts): string {
  if (f.verdict === "go") return `Oui : ${f.targetPower} W tenables jusqu'à l'arrivée.`;
  if (f.verdict === "partial") {
    return `Partiel : ${f.targetPower} W pendant ${fmtDuration(f.attackSeconds)} maximum.`;
  }
  return `Non : reste sous ${f.maxPowerToFinish} W jusqu'à l'arrivée.`;
}

export function statusText(f: StatusFacts): string {
  const finish = f.maxPowerToFinish !== undefined ? ` ${f.maxPowerToFinish} W max jusqu'à l'arrivée.` : "";
  return `Réserve ${f.balancePercent} %.${finish}`;
}
