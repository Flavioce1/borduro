/**
 * Understands a typed (or transcribed) question with simple, testable rules.
 * The language model plays no part here: the code decides what the question is about.
 * English and French are both understood whatever the language setting: a rider may mix them.
 *
 * A question no rule recognizes is compared with labelled examples (nearest.ts); if none is close, it goes to the
 * model as a free question. Both are measured on made-up questions of a rider out of breath: scripts/question-eval.
 */
import { readableQuestion } from "./heard";
import { HOW_HARD, MEASURES, NOT_NOW, TO_THE_TOP, type Measure } from "./intentWords";
import { intentOf } from "./intents";
import { nearestTo } from "./nearest";
import { readDurationS, readPower, readRemainingKm, readZone } from "./quantities";
import examples from "./questionExamples.json";

export type Intent = "attack" | "status" | "bridge" | "rival" | "peloton" | "hold" | "zone" | "ahead" | "unknown";

export interface ParsedQuestion {
  intent: Intent;
  /** Explicit target power: "at 350 W", "à 350 W". */
  targetPower?: number;
  /** Change of power: "+80 W", "plus 80 watts", "80 W de plus"; negative for "80 W less", "baisser de 80 W". */
  deltaPower?: number;
  /** Power counted from the rider's threshold: "30 W above my threshold"; negative for "below". */
  overThreshold?: number;
  /** Distance to the finish, only when the question says so: "5 km to go", "4.5 km left", "il reste 4,5 km". */
  remainingKm?: number;
  /** Target effort duration: "for 2 min", "90 s", "2 min 30", "pendant 2 min". */
  durationS?: number;
  /** Zone named in the question: "zone 2", "endurance", "seuil" (1 to 6, see src/coach/live.ts). */
  zone?: number;
  /** A hold question about power rather than time: "how hard can I keep going?", "quelle puissance je peux tenir ?". */
  horizon?: boolean;
  /** An effort to the top of the climb rather than to the finish: "300 W to the top?". */
  toTop?: boolean;
}

/** Read on the first question no rule recognizes: about 0.1 s. */
let nearest: ReturnType<typeof nearestTo> | undefined;
function nearestExample(q: string, unseen: boolean): Intent | undefined {
  nearest ??= nearestTo(examples.map((e) => ({ text: readableQuestion(e.text), intent: e.expect.intent as Intent })));
  return nearest(q, unseen ? q : undefined);
}

/** `unseen` leaves this very question out of the examples, to measure the parser on questions they hold. */
export function parseQuestion(text: string, { unseen = false }: { unseen?: boolean } = {}): ParsedQuestion {
  const q = readableQuestion(text);
  const remainingKm = readRemainingKm(q);
  const durationS = readDurationS(q);
  const { targetPower, deltaPower, overThreshold } = readPower(q);
  const zone = readZone(q);
  const intent =
    intentOf(q, {
      power: targetPower !== undefined || overThreshold !== undefined,
      change: deltaPower !== undefined,
      timed: durationS !== undefined,
      zone: zone !== undefined,
    }) ??
    nearestExample(q, unseen) ??
    "unknown";
  return {
    intent,
    ...(remainingKm !== undefined && { remainingKm }),
    ...(durationS !== undefined && { durationS }),
    ...(deltaPower !== undefined && { deltaPower }),
    ...(targetPower !== undefined && { targetPower }),
    ...(overThreshold !== undefined && { overThreshold }),
    ...(zone !== undefined && { zone }),
    ...(intent === "hold" && HOW_HARD.test(q) && { horizon: true }),
    ...((intent === "hold" || intent === "attack") && durationS === undefined && remainingKm === undefined && TO_THE_TOP.test(q) && { toTop: true }),
  };
}

/** The figure of the moment that a free question asks for: "what's my heart rate?", "il reste combien de kilomètres ?". */
export function measureAsked(text: string): Measure | undefined {
  const q = readableQuestion(text);
  return NOT_NOW.test(q) ? undefined : MEASURES.find(([, pattern]) => pattern.test(q))?.[0];
}
