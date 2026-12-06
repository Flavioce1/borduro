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

/** Default power increase when the question gives no number ("can I attack?"). */
export const DEFAULT_ATTACK_DELTA_W = 100;
const RIVALS_STALE_MS = 15_000;

export interface AnswerContext {
  model: CriticalPowerModel;
  power: Reading;
  hr?: Reading;
  balanceJ: number;
  avg30s?: number;
  avg5min?: number;
  /** Rider weight (kg), used to compare against a rival's W/kg. */
  weightKg?: number;
  /** Total distance over the last 7 days (e.g. Strava), in km. */
  recentWeekKm?: number;
  /** Increase for "can I attack?" without a number (setting). Defaults to DEFAULT_ATTACK_DELTA_W. */
  defaultDeltaW?: number;
  /** Known race progress (game data or replay). */
  progress?: { remainingM: number; speedKmh: number };
  /** Nearby riders read live (Sauce or replay), kept in memory only. */
  rivals?: RivalsSnapshot;
  /** ID of a selected rider (e.g. a click on a row of the Peloton table). */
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
 * Prepares the answer: parses the question, checks the data, computes the facts.
 * Returns either a refusal with its reason, or a request for the model plus an immediate text
 * (shown right away, and kept if the server does not respond).
 */
export function prepareAnswer(question: string, ctx: AnswerContext): Prepared {
  const q = parseQuestion(question);
  if (q.intent === "unknown") {
    return { kind: "refuse", text: "I can answer “can I attack?”, “how am I doing?”, “should I bridge?” and “how strong is the rider ahead?”." };
  }
  if (ctx.power.status !== "ok" || ctx.power.value === undefined) {
    return { kind: "refuse", text: `No answer: ${describe(ctx.power)}.` };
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
      return { kind: "refuse", text: "No answer: rider data unavailable. Start Sauce for Zwift and enable it in Settings." };
    }
    if (q.intent === "peloton") {
      if (ctx.rivals.nearby.length === 0) {
        return { kind: "refuse", text: "No other riders detected around you yet." };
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
        return { kind: "refuse", text: "No group detected ahead yet: you're already at the front or in the group." };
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
    const qLower = question.toLocaleLowerCase("en");
    const target =
      (ctx.targetRiderId ? ctx.rivals.nearby.find((r) => r.id === ctx.targetRiderId) : undefined) ??
      ctx.rivals.nearby.find((r) => (r.firstName && qLower.includes(r.firstName.toLocaleLowerCase("en"))) || qLower.includes(r.name.toLocaleLowerCase("en"))) ??
      clustered.closestAhead;
    if (!target) {
      return { kind: "refuse", text: "No rider detected just ahead of you." };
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
    return { kind: "refuse", text: "No answer: remaining distance unknown. Say, for example, “5 km to go”." };
  }
  if (speedKmh === undefined || !(speedKmh > 0)) {
    return { kind: "refuse", text: "No answer: in-game speed unknown." };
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
  if (r.status === "missing") return "no power reading";
  if (r.status === "stale") return `power lost for ${fmtDuration((r.ageMs ?? 0) / 1000)}`;
  return `implausible power (${Math.round(r.lastRaw ?? 0)} W)`;
}

/** Immediate text, written by the code, decision first. */
export function attackText(f: CoachFacts): string {
  if (f.verdict === "go") {
    if (f.targetDurationS !== undefined) return `Yes: you can hold ${f.targetPower} W for ${fmtDuration(f.targetDurationS)}.`;
    return `Yes: you can hold ${f.targetPower} W to the finish.`;
  }
  if (f.verdict === "partial") {
    return `Partly: ${f.targetPower} W for ${fmtDuration(f.attackSeconds)} at most.`;
  }
  if (f.targetDurationS !== undefined) {
    return `No: ${f.targetPower} W for ${fmtDuration(f.targetDurationS)} is too much (max ${f.maxPowerToFinish} W).`;
  }
  return `No: stay under ${f.maxPowerToFinish} W to the finish.`;
}

export function statusText(f: StatusFacts): string {
  const finish = f.maxPowerToFinish !== undefined ? ` ${f.maxPowerToFinish} W max to the finish.` : "";
  return `Reserve ${f.balancePercent}%.${finish}`;
}

export function bridgeText(f: BridgeFacts): string {
  if (f.verdict === "bridge") {
    return `Yes: bridge at ${f.bridgePowerW} W for ${fmtDuration(f.bridgeSeconds)} (+${f.gapS} s), you'll keep ${f.afterBridgeBalancePercent}% reserve.`;
  }
  if (f.verdict === "wait") {
    return `Partly: bridging (+${f.gapS} s) would take ${f.bridgePowerW} W for ${fmtDuration(f.bridgeSeconds)}, wait for a better moment.`;
  }
  return `No: stay in your group, closing +${f.gapS} s at ${f.bridgePowerW} W would empty your reserve.`;
}

export function rivalText(f: RivalFacts): string {
  const levelText =
    f.level === "stronger" ? "Stronger than your threshold"
    : f.level === "weaker" ? "Within your reach"
    : f.level === "similar" ? "Close to your level"
    : "Level unclear";
  const details = [
    f.livePowerW !== undefined ? `${f.livePowerW} W` : undefined,
    f.liveWkg !== undefined ? `${f.liveWkg.toFixed(1)} W/kg` : undefined,
    f.liveHr !== undefined ? `${f.liveHr} bpm` : undefined,
    f.category ? `cat. ${f.category}` : undefined,
  ].filter(Boolean);
  const gap = f.gapS >= 0 ? `+${f.gapS}` : `${f.gapS}`;
  return `${levelText} (${gap} s${details.length ? ` · ${details.join(", ")}` : ""}).`;
}

export function pelotonText(f: PelotonFormFacts): string {
  const parts = [`${f.nearbyCount} rider${f.nearbyCount > 1 ? "s" : ""} around`];
  if (f.avgGroupPowerW !== undefined) parts.push(`pace ${f.avgGroupPowerW} W`);
  if (f.strongestWkg !== undefined) {
    parts.push(`strongest at ${f.strongestWkg.toFixed(1)} W/kg${f.strongestCategory ? ` (${f.strongestCategory})` : ""}`);
  }
  if (f.fatiguedCount > 0) parts.push(`${f.fatiguedCount} in the red`);
  return `${parts.join(" · ")}.`;
}
