/**
 * Understands a typed (or transcribed) question with simple, testable rules.
 * The language model plays no part here: the code decides what the question is about.
 * English and French are both understood whatever the language setting: a rider may mix them.
 *
 * The rules are measured on made-up questions of a rider out of breath: see scripts/question-eval.
 */
import { readable } from "./heard";
import { HOW_HARD } from "./intentWords";
import { intentOf } from "./intents";
import { readDurationS, readPower, readRemainingKm, readZone } from "./quantities";

export type Intent = "attack" | "status" | "bridge" | "rival" | "peloton" | "hold" | "zone" | "ahead" | "unknown";

export interface ParsedQuestion {
  intent: Intent;
  /** Explicit target power: "at 350 W", "à 350 W". */
  targetPower?: number;
  /** Change of power: "+80 W", "plus 80 watts", "80 W de plus"; negative for "80 W less", "baisser de 80 W". */
  deltaPower?: number;
  /** Distance to the finish, only when the question says so: "5 km to go", "4.5 km left", "il reste 4,5 km". */
  remainingKm?: number;
  /** Target effort duration: "for 2 min", "90 s", "2 min 30", "pendant 2 min". */
  durationS?: number;
  /** Zone named in the question: "zone 2", "endurance", "seuil" (1 to 6, see src/coach/live.ts). */
  zone?: number;
  /** A hold question about power rather than time: "how hard can I keep going?", "quelle puissance je peux tenir ?". */
  horizon?: boolean;
}

export function parseQuestion(text: string): ParsedQuestion {
  const q = readable(text);
  const remainingKm = readRemainingKm(q);
  const durationS = readDurationS(q);
  const { targetPower, deltaPower } = readPower(q);
  const zone = readZone(q);
  const intent = intentOf(q, {
    power: targetPower !== undefined,
    change: deltaPower !== undefined,
    timed: durationS !== undefined,
    zone: zone !== undefined,
  });
  return {
    intent,
    ...(remainingKm !== undefined && { remainingKm }),
    ...(durationS !== undefined && { durationS }),
    ...(deltaPower !== undefined && { deltaPower }),
    ...(targetPower !== undefined && { targetPower }),
    ...(zone !== undefined && { zone }),
    ...(intent === "hold" && HOW_HARD.test(q) && { horizon: true }),
  };
}
