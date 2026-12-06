import type { CriticalPowerModel } from "../engine/criticalPower";
import { assessBridge, type BridgeFacts } from "../rivals/assessBridge";
import { assessPelotonForm, type PelotonFormFacts } from "../rivals/assessPelotonForm";
import { assessRival, type RivalFacts } from "../rivals/assessRival";
import { clusterRivals } from "../rivals/groups";
import type { RivalsSnapshot } from "../rivals/types";
import type { Reading } from "../sensors/liveReadings";
import { decide, decideForDuration, type CoachFacts } from "./decide";
import { parseQuestion } from "./questions";
import type { CoachRequest } from "./request";
import { buildStatusFacts, type StatusFacts } from "./status";

/** Ecart de puissance par defaut quand la question ne precise rien ("je peux attaquer ?"). */
export const DEFAULT_ATTACK_DELTA_W = 100;
const RIVALS_STALE_MS = 15_000;

export interface AnswerContext {
  model: CriticalPowerModel;
  power: Reading;
  hr?: Reading;
  balanceJ: number;
  avg30s?: number;
  avg5min?: number;
  /** Poids de l'athlete (kg), utile pour comparer les W/kg d'un rival. */
  weightKg?: number;
  /** Volume cumule sur les 7 derniers jours (ex. Strava), en km. */
  recentWeekKm?: number;
  /** Ecart pour "je peux attaquer ?" sans chiffre (reglage). Par defaut DEFAULT_ATTACK_DELTA_W. */
  defaultDeltaW?: number;
  /** Progression de course connue (fichier du jeu ou rejeu). */
  progress?: { remainingM: number; speedKmh: number };
  /** Coureurs proches lus en direct (Sauce ou rejeu), en memoire uniquement. */
  rivals?: RivalsSnapshot;
  /** Identifiant d'un coureur cible (ex. clic sur une ligne du tableau Peloton). */
  targetRiderId?: string;
  nowMs?: number;
}

export type Prepared =
  | { kind: "refuse"; text: string }
  | { kind: "ready"; request: CoachRequest; quickText: string };

const fmtDuration = (s: number) => {
  const t = Math.round(s);
  const m = Math.floor(t / 60);
  const rem = t % 60;
  if (m > 0) return rem > 0 ? `${m} min ${rem} s` : `${m} min`;
  return `${t} s`;
};

/**
 * Prepare la reponse : comprend la question, verifie les donnees, calcule les faits.
 * Renvoie soit un refus explique, soit une requete pour le modele + un texte immediat
 * (affiche tout de suite, et garde si le serveur ne repond pas).
 */
export function prepareAnswer(question: string, ctx: AnswerContext): Prepared {
  const q = parseQuestion(question);
  if (q.intent === "unknown") {
    return { kind: "refuse", text: "Je réponds à « je peux attaquer ? », « comment je suis ? », « je saute ? » et « celui devant est-il fort ? »." };
  }
  if (ctx.power.status !== "ok" || ctx.power.value === undefined) {
    return { kind: "refuse", text: `Pas de réponse : puissance ${describe(ctx.power)}.` };
  }

  const hrValue = ctx.hr?.status === "ok" ? ctx.hr.value : undefined;
  const remainingM = q.remainingKm !== undefined ? q.remainingKm * 1000 : ctx.progress?.remainingM;
  const speedKmh = ctx.progress?.speedKmh;
  const remainingS =
    remainingM !== undefined && speedKmh !== undefined && speedKmh > 0 ? remainingM / (speedKmh / 3.6) : undefined;

  if (q.intent === "status") {
    const facts = buildStatusFacts({ ...ctx, hr: hrValue, remainingS });
    return { kind: "ready", request: { kind: "status", facts }, quickText: statusText(facts) };
  }

  if (q.intent === "bridge" || q.intent === "rival" || q.intent === "peloton") {
    const now = ctx.nowMs ?? Date.now();
    if (!ctx.rivals || now - ctx.rivals.updatedAtMs > RIVALS_STALE_MS) {
      return { kind: "refuse", text: "Pas de réponse : données des rivaux indisponibles. Lance Sauce for Zwift et active-le dans les réglages." };
    }
    if (q.intent === "peloton") {
      if (ctx.rivals.nearby.length === 0) {
        return { kind: "refuse", text: "Aucun autre coureur détecté autour de toi pour le moment." };
      }
      const facts = assessPelotonForm({
        nearby: ctx.rivals.nearby,
        myCpW: ctx.model.cp,
        myWeightKg: ctx.weightKg,
        balancePercent: (ctx.balanceJ / ctx.model.wPrime) * 100,
      });
      return { kind: "ready", request: { kind: "peloton", facts }, quickText: pelotonText(facts) };
    }
    const clustered = clusterRivals(ctx.rivals.nearby);
    if (q.intent === "bridge") {
      const ahead = clustered.groupAhead;
      if (!ahead) {
        return { kind: "refuse", text: "Aucun groupe devant détecté pour le moment : tu es déjà devant ou dans le groupe." };
      }
      const facts = assessBridge({
        model: ctx.model,
        balanceJ: ctx.balanceJ,
        currentPowerW: ctx.avg30s ?? ctx.power.value,
        speedKmh,
        gapS: ahead.gapS,
        groupSize: ahead.size,
        groupAheadPowerW: ahead.avgPowerW,
        groupAheadSpeedKmh: ahead.speedKmh,
        remainingS,
        hr: hrValue,
      });
      return { kind: "ready", request: { kind: "bridge", facts }, quickText: bridgeText(facts) };
    }
    const qLower = question.toLocaleLowerCase("fr");
    const target =
      (ctx.targetRiderId ? ctx.rivals.nearby.find((r) => r.id === ctx.targetRiderId) : undefined) ??
      ctx.rivals.nearby.find((r) => (r.firstName && qLower.includes(r.firstName.toLocaleLowerCase("fr"))) || qLower.includes(r.name.toLocaleLowerCase("fr"))) ??
      clustered.closestAhead;
    if (!target) {
      return { kind: "refuse", text: "Aucun coureur détecté juste devant toi." };
    }
    const facts = assessRival({ rider: target, myCpW: ctx.model.cp, myWeightKg: ctx.weightKg });
    return { kind: "ready", request: { kind: "rival", facts }, quickText: rivalText(facts) };
  }

  const base = ctx.avg30s ?? ctx.power.value;
  const targetPower = Math.round(q.targetPower ?? base + (q.deltaPower ?? ctx.defaultDeltaW ?? DEFAULT_ATTACK_DELTA_W));

  if (q.durationS !== undefined) {
    const facts = decideForDuration(
      ctx.model,
      { balanceJ: ctx.balanceJ, hr: hrValue, remainingS },
      targetPower,
      q.durationS,
    );
    facts.balancePercent = Math.round(facts.balancePercent);
    facts.attackSeconds = Math.round(facts.attackSeconds);
    return { kind: "ready", request: { kind: "attack", facts }, quickText: attackText(facts) };
  }

  if (remainingM === undefined || remainingM <= 0) {
    return { kind: "refuse", text: "Pas de réponse : distance restante inconnue. Dis par exemple « il reste 5 km »." };
  }
  if (speedKmh === undefined || !(speedKmh > 0)) {
    return { kind: "refuse", text: "Pas de réponse : vitesse dans le jeu inconnue." };
  }
  const facts = decide(
    ctx.model,
    { powerNow: ctx.power.value, hr: hrValue, speedKmh, distanceRemainingM: remainingM, balanceJ: ctx.balanceJ },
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
  if (f.verdict === "go") {
    if (f.targetDurationS !== undefined) return `Oui : ${f.targetPower} W tenables pendant ${fmtDuration(f.targetDurationS)}.`;
    return `Oui : ${f.targetPower} W tenables jusqu'à l'arrivée.`;
  }
  if (f.verdict === "partial") {
    return `Partiel : ${f.targetPower} W pendant ${fmtDuration(f.attackSeconds)} maximum.`;
  }
  if (f.targetDurationS !== undefined) {
    return `Non : trop juste pour ${f.targetPower} W sur ${fmtDuration(f.targetDurationS)} (max ${f.maxPowerToFinish} W).`;
  }
  return `Non : reste sous ${f.maxPowerToFinish} W jusqu'à l'arrivée.`;
}

export function statusText(f: StatusFacts): string {
  const finish = f.maxPowerToFinish !== undefined ? ` ${f.maxPowerToFinish} W max jusqu'à l'arrivée.` : "";
  return `Réserve ${f.balancePercent} %.${finish}`;
}

export function bridgeText(f: BridgeFacts): string {
  if (f.verdict === "bridge") {
    return `Oui : saute à ${f.bridgePowerW} W pendant ${fmtDuration(f.bridgeSeconds)} (+${f.gapS} s), il te restera ${f.afterBridgeBalancePercent} % de réserve.`;
  }
  if (f.verdict === "wait") {
    return `Partiel : le pont (+${f.gapS} s) coûterait ${f.bridgePowerW} W sur ${fmtDuration(f.bridgeSeconds)}, attends un meilleur moment.`;
  }
  return `Non : reste dans ton groupe, boucher +${f.gapS} s à ${f.bridgePowerW} W viderait ta réserve.`;
}

export function rivalText(f: RivalFacts): string {
  const levelText =
    f.level === "stronger" ? "Plus fort que ton seuil"
    : f.level === "weaker" ? "À ta portée"
    : f.level === "similar" ? "Niveau proche du tien"
    : "Niveau incertain";
  const details = [
    f.livePowerW !== undefined ? `${f.livePowerW} W` : undefined,
    f.liveWkg !== undefined ? `${f.liveWkg.toFixed(1).replace(".", ",")} W/kg` : undefined,
    f.liveHr !== undefined ? `${f.liveHr} bpm` : undefined,
    f.category ? `cat. ${f.category}` : undefined,
  ].filter(Boolean);
  const gap = f.gapS >= 0 ? `+${f.gapS}` : `${f.gapS}`;
  return `${levelText} (${gap} s${details.length ? ` · ${details.join(", ")}` : ""}).`;
}

export function pelotonText(f: PelotonFormFacts): string {
  const parts = [`${f.nearbyCount} coureur${f.nearbyCount > 1 ? "s" : ""} autour`];
  if (f.avgGroupPowerW !== undefined) parts.push(`allure ${f.avgGroupPowerW} W`);
  if (f.strongestWkg !== undefined) {
    parts.push(`plus fort à ${f.strongestWkg.toFixed(1).replace(".", ",")} W/kg${f.strongestCategory ? ` (${f.strongestCategory})` : ""}`);
  }
  if (f.fatiguedCount > 0) parts.push(`${f.fatiguedCount} dans le rouge`);
  return `${parts.join(" · ")}.`;
}
