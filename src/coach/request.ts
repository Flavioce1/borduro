import type { CoachFacts, Verdict } from "./decide";
import type { StatusFacts } from "./status";

/**
 * Ce que l'application envoie au serveur : uniquement des faits calcules.
 * Jamais de fichier FIT, jamais de serie de watts.
 */
export type CoachRequest = { kind: "attack"; facts: CoachFacts } | { kind: "status"; facts: StatusFacts };

const VERDICTS: readonly Verdict[] = ["go", "partial", "no"];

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
    return {
      kind,
      facts: {
        verdict: f.verdict as Verdict,
        targetPower: num(f, "targetPower", 0, 3000),
        attackSeconds: num(f, "attackSeconds", 0, DAY),
        remainingS: num(f, "remainingS", 0, DAY),
        balancePercent: num(f, "balancePercent", -1000, 100),
        maxPowerToFinish: num(f, "maxPowerToFinish", 0, 3000),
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
      maxPowerToFinish: optNum(f, "maxPowerToFinish", 0, 3000),
      remainingS: optNum(f, "remainingS", 0, DAY),
    };
    for (const [k, v] of Object.entries(optional)) if (v !== undefined) (s as unknown as Record<string, number>)[k] = v;
    return { kind, facts: s };
  }
  throw new Error("Type de question inconnu.");
}
