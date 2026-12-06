import type { BridgeFacts, BridgeVerdict } from "../rivals/assessBridge";
import type { PelotonFormFacts } from "../rivals/assessPelotonForm";
import type { RivalFacts, RivalLevel } from "../rivals/assessRival";
import type { RiderCategory } from "../rivals/types";
import type { CoachFacts, Verdict } from "./decide";
import type { StatusFacts } from "./status";

/**
 * Ce que l'application envoie au serveur : uniquement des faits calcules.
 * Jamais de fichier FIT, jamais de serie de watts, jamais de noms personnels de rivaux.
 */
export type CoachRequest =
  | { kind: "attack"; facts: CoachFacts }
  | { kind: "status"; facts: StatusFacts }
  | { kind: "bridge"; facts: BridgeFacts }
  | { kind: "rival"; facts: RivalFacts }
  | { kind: "peloton"; facts: PelotonFormFacts };

const VERDICTS: readonly Verdict[] = ["go", "partial", "no"];
const BRIDGE_VERDICTS: readonly BridgeVerdict[] = ["bridge", "wait", "stay"];
const RIVAL_LEVELS: readonly RivalLevel[] = ["stronger", "similar", "weaker", "unknown"];
const CATEGORIES: readonly RiderCategory[] = ["A+", "A", "B", "C", "D"];

function num(o: Record<string, unknown>, key: string, min: number, max: number): number {
  const v = o[key];
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) {
    throw new Error(`Champ invalide : ${key}`);
  }
  return v;
}

function optNum(o: Record<string, unknown>, key: string, min: number, max: number): number | undefined {
  return o[key] === undefined ? undefined : num(o, key, min, max);
}

function bool(o: Record<string, unknown>, key: string): boolean {
  if (typeof o[key] !== "boolean") throw new Error(`Champ invalide : ${key}`);
  return o[key] as boolean;
}

/**
 * Verifie une requete recue (cote serveur) et la reconstruit champ par champ :
 * tout champ inconnu est ignore, toute valeur hors bornes est refusee.
 */
export function validateCoachRequest(input: unknown): CoachRequest {
  if (typeof input !== "object" || input === null) throw new Error("Requete invalide.");
  const { kind, facts } = input as { kind?: unknown; facts?: unknown };
  if (typeof facts !== "object" || facts === null) throw new Error("Faits manquants.");
  const f = facts as Record<string, unknown>;
  const DAY = 86_400;

  if (kind === "attack") {
    if (!VERDICTS.includes(f.verdict as Verdict)) throw new Error("Champ invalide : verdict");
    const targetDurationS = optNum(f, "targetDurationS", 1, DAY);
    const hr = optNum(f, "hr", 30, 250);
    return {
      kind,
      facts: {
        verdict: f.verdict as Verdict,
        targetPower: num(f, "targetPower", 0, 3000),
        attackSeconds: num(f, "attackSeconds", 0, DAY),
        ...(targetDurationS !== undefined && { targetDurationS }),
        remainingS: num(f, "remainingS", 0, DAY),
        balancePercent: num(f, "balancePercent", -1000, 100),
        maxPowerToFinish: num(f, "maxPowerToFinish", 0, 3000),
        ...(hr !== undefined && { hr }),
        profileLikelyLow: bool(f, "profileLikelyLow"),
      },
    };
  }
  if (kind === "status") {
    const s: StatusFacts = {
      balancePercent: num(f, "balancePercent", -1000, 100),
      cp: num(f, "cp", 1, 1000),
      profileLikelyLow: bool(f, "profileLikelyLow"),
    };
    const optional = {
      avg30s: optNum(f, "avg30s", 0, 3000),
      avg5min: optNum(f, "avg5min", 0, 3000),
      hr: optNum(f, "hr", 30, 250),
      maxPowerToFinish: optNum(f, "maxPowerToFinish", 0, 3000),
      remainingS: optNum(f, "remainingS", 0, DAY),
      recentWeekKm: optNum(f, "recentWeekKm", 0, 3000),
    };
    for (const [k, v] of Object.entries(optional)) if (v !== undefined) (s as unknown as Record<string, number>)[k] = v;
    return { kind, facts: s };
  }
  if (kind === "bridge") {
    if (!BRIDGE_VERDICTS.includes(f.verdict as BridgeVerdict)) throw new Error("Champ invalide : verdict");
    const groupAheadPowerW = optNum(f, "groupAheadPowerW", 0, 3000);
    const remainingS = optNum(f, "remainingS", 0, DAY);
    const hr = optNum(f, "hr", 30, 250);
    return {
      kind,
      facts: {
        verdict: f.verdict as BridgeVerdict,
        gapS: num(f, "gapS", 0.1, 600),
        groupSize: num(f, "groupSize", 1, 200),
        ...(groupAheadPowerW !== undefined && { groupAheadPowerW }),
        bridgePowerW: num(f, "bridgePowerW", 0, 3000),
        bridgeSeconds: num(f, "bridgeSeconds", 1, 3600),
        balancePercent: num(f, "balancePercent", -1000, 100),
        afterBridgeBalancePercent: num(f, "afterBridgeBalancePercent", -1000, 100),
        ...(remainingS !== undefined && { remainingS }),
        ...(hr !== undefined && { hr }),
        profileLikelyLow: bool(f, "profileLikelyLow"),
      },
    };
  }
  if (kind === "rival") {
    if (!RIVAL_LEVELS.includes(f.level as RivalLevel)) throw new Error("Champ invalide : level");
    const category = CATEGORIES.includes(f.category as RiderCategory) ? (f.category as RiderCategory) : undefined;
    const livePowerW = optNum(f, "livePowerW", 0, 3000);
    const liveWkg = optNum(f, "liveWkg", 0, 25);
    const liveHr = optNum(f, "liveHr", 30, 250);
    const effortPctFtp = optNum(f, "effortPctFtp", 0, 400);
    const racingScore = optNum(f, "racingScore", 0, 2000);
    const ftpWkg = optNum(f, "ftpWkg", 0, 12);
    const peak5mW = optNum(f, "peak5mW", 0, 2000);
    const myCpWkg = optNum(f, "myCpWkg", 0, 12);
    const gapS = num(f, "gapS", -600, 600);
    return {
      kind,
      facts: {
        riderLabel: gapS >= 0 ? "Coureur devant" : "Coureur derriere",
        gapS,
        level: f.level as RivalLevel,
        ...(livePowerW !== undefined && { livePowerW }),
        ...(liveWkg !== undefined && { liveWkg }),
        ...(liveHr !== undefined && { liveHr }),
        ...(effortPctFtp !== undefined && { effortPctFtp }),
        ...(category && { category }),
        ...(racingScore !== undefined && { racingScore }),
        ...(ftpWkg !== undefined && { ftpWkg }),
        ...(peak5mW !== undefined && { peak5mW }),
        myCpW: num(f, "myCpW", 1, 1000),
        ...(myCpWkg !== undefined && { myCpWkg }),
      },
    };
  }
  if (kind === "peloton") {
    const strongestCategory = CATEGORIES.includes(f.strongestCategory as RiderCategory)
      ? (f.strongestCategory as RiderCategory)
      : undefined;
    const strongestGapS = optNum(f, "strongestGapS", -600, 600);
    const strongestPowerW = optNum(f, "strongestPowerW", 0, 3000);
    const strongestWkg = optNum(f, "strongestWkg", 0, 25);
    const strongestEffortPct = optNum(f, "strongestEffortPct", 0, 400);
    const avgGroupPowerW = optNum(f, "avgGroupPowerW", 0, 3000);
    const avgGroupWkg = optNum(f, "avgGroupWkg", 0, 25);
    const myCpWkg = optNum(f, "myCpWkg", 0, 12);
    return {
      kind,
      facts: {
        nearbyCount: num(f, "nearbyCount", 1, 200),
        aheadCount: num(f, "aheadCount", 0, 200),
        inGroupCount: num(f, "inGroupCount", 0, 200),
        behindCount: num(f, "behindCount", 0, 200),
        ...(strongestGapS !== undefined && { strongestGapS }),
        ...(strongestPowerW !== undefined && { strongestPowerW }),
        ...(strongestWkg !== undefined && { strongestWkg }),
        ...(strongestCategory && { strongestCategory }),
        ...(strongestEffortPct !== undefined && { strongestEffortPct }),
        fatiguedCount: num(f, "fatiguedCount", 0, 200),
        ...(avgGroupPowerW !== undefined && { avgGroupPowerW }),
        ...(avgGroupWkg !== undefined && { avgGroupWkg }),
        myCpW: num(f, "myCpW", 1, 1000),
        ...(myCpWkg !== undefined && { myCpWkg }),
        balancePercent: num(f, "balancePercent", -1000, 100),
      },
    };
  }
  throw new Error("Type de question inconnu.");
}
