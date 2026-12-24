import type { BridgeFacts, BridgeVerdict } from "../rivals/assessBridge";
import type { PelotonFormFacts } from "../rivals/assessPelotonForm";
import { riderLabel, type RivalFacts, type RivalLevel } from "../rivals/assessRival";
import type { RiderCategory } from "../rivals/types";
import type { Form } from "../engine/load";
import { MAX_FEATURES, type AheadFacts, type AheadFeatureFacts } from "./ahead";
import type { CoachFacts, FinishBasis, Verdict } from "./decide";
import { cleanQuestion, MAX_QUESTION_LENGTH, type FreeFacts } from "./free";
import type { HoldFacts } from "./hold";
import { isLanguage, type Language } from "./language";
import {
  BALANCE_PERCENT_BOUNDS,
  LIVE_BOUNDS,
  MAX_DURATION_S,
  SIGNALS,
  type LiveFacts,
  type Signal,
  type ZoneFacts,
} from "./live";
import type { RiderFacts } from "./rider";
import type { StatusFacts } from "./status";

export type Mode = "race" | "ride";

/**
 * What the app sends to the server: computed facts only.
 * Never a FIT file, never a power series, never a date or a place, never a rival's personal name.
 * The only text is the rider's own free question, cleaned and capped (see src/coach/free.ts).
 */
export type CoachRequest = (
  | { kind: "attack"; facts: CoachFacts }
  | { kind: "status"; facts: StatusFacts }
  | { kind: "bridge"; facts: BridgeFacts }
  | { kind: "rival"; facts: RivalFacts }
  | { kind: "peloton"; facts: PelotonFormFacts }
  | { kind: "hold"; facts: HoldFacts }
  | { kind: "zone"; facts: ZoneFacts }
  | { kind: "free"; facts: FreeFacts }
  | { kind: "ahead"; facts: AheadFacts }
) & {
  /** Language of the answer. Absent from older clients, which means English. */
  language?: Language;
  /** Race (a finish line) or ride (none). Absent from older clients, which means a race. */
  mode?: Mode;
  /** The rider's profile and history, and the ride right now. Absent from older clients. */
  rider?: RiderFacts;
  live?: LiveFacts;
};

const VERDICTS: readonly Verdict[] = ["go", "partial", "no"];
const BRIDGE_VERDICTS: readonly BridgeVerdict[] = ["bridge", "wait", "stay"];
const RIVAL_LEVELS: readonly RivalLevel[] = ["stronger", "similar", "weaker", "unknown"];
const CATEGORIES: readonly RiderCategory[] = ["A+", "A", "B", "C", "D"];
const MODES: readonly Mode[] = ["race", "ride"];
const FORMS: readonly Form[] = ["fresh", "normal", "tired", "very-tired"];
const FINISH_BASES: readonly FinishBasis[] = ["course", "speed"];
/** Sauce for Zwift lists every rider up to 15 minutes ahead and behind: hundreds of them in a big event. */
const MAX_GAP_S = 900;
const MAX_RIDERS = 10_000;
const FEATURE_KINDS: readonly AheadFeatureFacts["kind"][] = ["climb", "descent"];

function num(o: Record<string, unknown>, key: string, min: number, max: number): number {
  const v = o[key];
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) {
    throw new Error(`Invalid field: ${key}`);
  }
  return v;
}

function optNum(o: Record<string, unknown>, key: string, min: number, max: number): number | undefined {
  return o[key] === undefined ? undefined : num(o, key, min, max);
}

function bool(o: Record<string, unknown>, key: string): boolean {
  if (typeof o[key] !== "boolean") throw new Error(`Invalid field: ${key}`);
  return o[key] as boolean;
}

function optBool(o: Record<string, unknown>, key: string): boolean | undefined {
  return o[key] === undefined ? undefined : bool(o, key);
}

/** Copies the optional numeric fields that are present, each within its bounds; other keys are dropped. */
function optionalNumbers<T>(o: Record<string, unknown>, bounds: Record<string, readonly [number, number]>): Partial<T> {
  const out: Record<string, number> = {};
  for (const [key, [min, max]] of Object.entries(bounds)) {
    const v = optNum(o, key, min, max);
    if (v !== undefined) out[key] = v;
  }
  return out as Partial<T>;
}

function record(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`Invalid field: ${name}`);
  return value as Record<string, unknown>;
}

/** Bounds of the required rider facts, clamped on build and strictly enforced on validation. */
const RIDER_REQUIRED_BOUNDS = {
  cpW: [1, 1000],
  wPrimeKJ: [0.1, 100],
  profileRides: [0, 100_000],
  weekRides: [0, 100],
  weekHours: [0, 168],
  weekKm: [0, 10_000],
  monthHours: [0, 672],
  monthKm: [0, 40_000],
} as const;

/** Bounds of the rider facts: wide enough for any real rider, narrow enough to stop nonsense. */
const RIDER_BOUNDS = {
  weightKg: [25, 250],
  best5sW: [0, 3000],
  best1minW: [0, 3000],
  best5minW: [0, 3000],
  best20minW: [0, 3000],
  newestRideDays: [0, 36_500],
  daysSinceHard: [0, 36_500],
  hrAtCp: [60, 230],
  maxHrSeen: [80, 240],
  races: [0, 1000],
  raceMin: [1, 1440],
  raceKm: [0, 1000],
  racesEmptied: [0, 1000],
  racesBlewUp: [0, 1000],
} as const;

export function validateRiderFacts(input: unknown): RiderFacts {
  const f = record(input, "rider");
  const form = f.form;
  if (form !== undefined && !FORMS.includes(form as Form)) throw new Error("Invalid field: form");
  const required: Record<string, number> = {};
  for (const [key, [min, max]] of Object.entries(RIDER_REQUIRED_BOUNDS)) required[key] = num(f, key, min, max);
  return {
    ...(required as Pick<RiderFacts, keyof typeof RIDER_REQUIRED_BOUNDS>),
    ...optionalNumbers<RiderFacts>(f, RIDER_BOUNDS),
    ...(form !== undefined && { form: form as Form }),
  };
}

/** Keeps rider facts within allow-list bounds: clamps required fields, omits out-of-bounds optional ones. */
export function fitRiderFacts(rider: RiderFacts): RiderFacts | undefined {
  const required: Record<string, number> = {};
  for (const [key, [min, max]] of Object.entries(RIDER_REQUIRED_BOUNDS)) {
    const v = rider[key as keyof typeof RIDER_REQUIRED_BOUNDS];
    if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
    required[key] = Math.min(max, Math.max(min, v));
  }
  const optional: Record<string, number> = {};
  for (const [key, [min, max]] of Object.entries(RIDER_BOUNDS)) {
    const v = rider[key as keyof typeof RIDER_BOUNDS];
    if (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max) optional[key] = v;
  }
  return {
    ...(required as Pick<RiderFacts, keyof typeof RIDER_REQUIRED_BOUNDS>),
    ...(optional as Partial<RiderFacts>),
    ...(rider.form !== undefined && FORMS.includes(rider.form) && { form: rider.form }),
  };
}

function optFinishBasis(f: Record<string, unknown>): { finishBasis?: FinishBasis } {
  const v = f.finishBasis;
  if (v === undefined) return {};
  if (!FINISH_BASES.includes(v as FinishBasis)) throw new Error("Invalid field: finishBasis");
  return { finishBasis: v as FinishBasis };
}

export function validateLiveFacts(input: unknown): LiveFacts {
  const f = record(input, "live");
  const lost = f.lost;
  if (
    lost !== undefined &&
    (!Array.isArray(lost) || lost.length > SIGNALS.length || new Set(lost).size !== lost.length || !lost.every((s) => SIGNALS.includes(s as Signal)))
  ) {
    throw new Error("Invalid field: lost");
  }
  return {
    balancePercent: num(f, "balancePercent", BALANCE_PERCENT_BOUNDS[0], BALANCE_PERCENT_BOUNDS[1]),
    ...optionalNumbers<LiveFacts>(f, LIVE_BOUNDS),
    ...optFinishBasis(f),
    ...(lost !== undefined && lost.length > 0 && { lost: [...(lost as Signal[])] }),
  };
}

/**
 * Validates a received request (server side) and rebuilds it field by field:
 * unknown fields are dropped, out-of-range values are rejected.
 */
export function validateCoachRequest(input: unknown): CoachRequest {
  if (typeof input !== "object" || input === null) throw new Error("Invalid request.");
  const { kind, facts, language: rawLanguage, mode, rider, live } = input as Record<string, unknown>;
  if (typeof facts !== "object" || facts === null) throw new Error("Missing facts.");
  if (rawLanguage !== undefined && !isLanguage(rawLanguage)) throw new Error("Invalid field: language");
  if (mode !== undefined && !MODES.includes(mode as Mode)) throw new Error("Invalid field: mode");
  const context = {
    ...(mode !== undefined && { mode: mode as Mode }),
    ...(rider !== undefined && { rider: validateRiderFacts(rider) }),
    ...(live !== undefined && { live: validateLiveFacts(live) }),
  };
  const request = validateFacts(kind, facts as Record<string, unknown>, rawLanguage ?? "en");
  return { ...request, ...context };
}

/** Dispatches to the validator of the question type; each one checks its own fields. */
function validateFacts(kind: unknown, f: Record<string, unknown>, language: Language): CoachRequest {
  switch (kind) {
    case "attack":
      return attackRequest(f, language);
    case "status":
      return statusRequest(f, language);
    case "bridge":
      return bridgeRequest(f, language);
    case "rival":
      return rivalRequest(f, language);
    case "peloton":
      return pelotonRequest(f, language);
    case "hold":
      return holdRequest(f, language);
    case "zone":
      return zoneRequest(f, language);
    case "free":
      return freeRequest(f, language);
    case "ahead":
      return aheadRequest(f, language);
    default:
      throw new Error("Unknown question type.");
  }
}

function attackRequest(f: Record<string, unknown>, language: Language): CoachRequest {
  if (!VERDICTS.includes(f.verdict as Verdict)) throw new Error("Invalid field: verdict");
  const targetDurationS = optNum(f, "targetDurationS", 1, MAX_DURATION_S);
  const hr = optNum(f, "hr", 30, 250);
  return {
    kind: "attack",
    language,
    facts: {
      verdict: f.verdict as Verdict,
      targetPower: num(f, "targetPower", 0, 3000),
      attackSeconds: num(f, "attackSeconds", 0, MAX_DURATION_S),
      ...(targetDurationS !== undefined && { targetDurationS }),
      remainingS: num(f, "remainingS", 0, MAX_DURATION_S),
      balancePercent: num(f, "balancePercent", -1000, 100),
      maxPowerToFinish: num(f, "maxPowerToFinish", 0, 3000),
      ...(hr !== undefined && { hr }),
      profileLikelyLow: bool(f, "profileLikelyLow"),
      ...optFinishBasis(f),
    },
  };
}

function statusRequest(f: Record<string, unknown>, language: Language): CoachRequest {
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
    remainingS: optNum(f, "remainingS", 0, MAX_DURATION_S),
    recentWeekKm: optNum(f, "recentWeekKm", 0, 3000),
  };
  for (const [k, v] of Object.entries(optional)) if (v !== undefined) (s as unknown as Record<string, number>)[k] = v;
  return { kind: "status", language, facts: s };
}

function bridgeRequest(f: Record<string, unknown>, language: Language): CoachRequest {
  if (!BRIDGE_VERDICTS.includes(f.verdict as BridgeVerdict)) throw new Error("Invalid field: verdict");
  const groupAheadPowerW = optNum(f, "groupAheadPowerW", 0, 3000);
  const remainingS = optNum(f, "remainingS", 0, MAX_DURATION_S);
  const hr = optNum(f, "hr", 30, 250);
  return {
    kind: "bridge",
    language,
    facts: {
      verdict: f.verdict as BridgeVerdict,
      gapS: num(f, "gapS", 0.1, MAX_GAP_S),
      groupSize: num(f, "groupSize", 1, MAX_RIDERS),
      ...(groupAheadPowerW !== undefined && { groupAheadPowerW }),
      bridgePowerW: num(f, "bridgePowerW", 0, 3000),
      bridgeSeconds: num(f, "bridgeSeconds", 1, MAX_DURATION_S),
      balancePercent: num(f, "balancePercent", -1000, 100),
      afterBridgeBalancePercent: num(f, "afterBridgeBalancePercent", -1000, 100),
      ...(remainingS !== undefined && { remainingS }),
      ...(hr !== undefined && { hr }),
      profileLikelyLow: bool(f, "profileLikelyLow"),
    },
  };
}

function rivalRequest(f: Record<string, unknown>, language: Language): CoachRequest {
  if (!RIVAL_LEVELS.includes(f.level as RivalLevel)) throw new Error("Invalid field: level");
  const category = CATEGORIES.includes(f.category as RiderCategory) ? (f.category as RiderCategory) : undefined;
  const livePowerW = optNum(f, "livePowerW", 0, 3000);
  const liveWkg = optNum(f, "liveWkg", 0, 25);
  const liveHr = optNum(f, "liveHr", 30, 250);
  const effortPctFtp = optNum(f, "effortPctFtp", 0, 400);
  const racingScore = optNum(f, "racingScore", 0, 2000);
  const ftpWkg = optNum(f, "ftpWkg", 0, 12);
  const peak5mW = optNum(f, "peak5mW", 0, 2000);
  const myCpWkg = optNum(f, "myCpWkg", 0, 12);
  const gapS = num(f, "gapS", -MAX_GAP_S, MAX_GAP_S);
  return {
    kind: "rival",
    language,
    facts: {
      riderLabel: riderLabel(gapS, language),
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

function pelotonRequest(f: Record<string, unknown>, language: Language): CoachRequest {
  const strongestCategory = CATEGORIES.includes(f.strongestCategory as RiderCategory)
    ? (f.strongestCategory as RiderCategory)
    : undefined;
  const strongestGapS = optNum(f, "strongestGapS", -MAX_GAP_S, MAX_GAP_S);
  const strongestPowerW = optNum(f, "strongestPowerW", 0, 3000);
  const strongestWkg = optNum(f, "strongestWkg", 0, 25);
  const strongestEffortPct = optNum(f, "strongestEffortPct", 0, 400);
  const avgGroupPowerW = optNum(f, "avgGroupPowerW", 0, 3000);
  const avgGroupWkg = optNum(f, "avgGroupWkg", 0, 25);
  const myCpWkg = optNum(f, "myCpWkg", 0, 12);
  return {
    kind: "peloton",
    language,
    facts: {
      nearbyCount: num(f, "nearbyCount", 1, MAX_RIDERS),
      aheadCount: num(f, "aheadCount", 0, MAX_RIDERS),
      inGroupCount: num(f, "inGroupCount", 0, MAX_RIDERS),
      behindCount: num(f, "behindCount", 0, MAX_RIDERS),
      ...(strongestGapS !== undefined && { strongestGapS }),
      ...(strongestPowerW !== undefined && { strongestPowerW }),
      ...(strongestWkg !== undefined && { strongestWkg }),
      ...(strongestCategory && { strongestCategory }),
      ...(strongestEffortPct !== undefined && { strongestEffortPct }),
      fatiguedCount: num(f, "fatiguedCount", 0, MAX_RIDERS),
      ...(avgGroupPowerW !== undefined && { avgGroupPowerW }),
      ...(avgGroupWkg !== undefined && { avgGroupWkg }),
      myCpW: num(f, "myCpW", 1, 1000),
      ...(myCpWkg !== undefined && { myCpWkg }),
      balancePercent: num(f, "balancePercent", -1000, 100),
    },
  };
}

function holdRequest(f: Record<string, unknown>, language: Language): CoachRequest {
  if (!VERDICTS.includes(f.verdict as Verdict)) throw new Error("Invalid field: verdict");
  const durationAssumed = optBool(f, "durationAssumed");
  return {
    kind: "hold",
    language,
    facts: {
      verdict: f.verdict as Verdict,
      powerW: num(f, "powerW", 0, 3000),
      current: bool(f, "current"),
      ...optionalNumbers<HoldFacts>(f, { holdS: [0, MAX_DURATION_S], durationS: [1, MAX_DURATION_S], maxPowerW: [0, 3000] }),
      ...(durationAssumed !== undefined && { durationAssumed }),
    },
  };
}

function zoneRequest(f: Record<string, unknown>, language: Language): CoachRequest {
  const verdict = f.verdict;
  if (verdict !== undefined && !VERDICTS.includes(verdict as Verdict)) throw new Error("Invalid field: verdict");
  const zone = num(f, "zone", 1, 6);
  if (!Number.isInteger(zone)) throw new Error("Invalid field: zone");
  const target = optNum(f, "targetZone", 1, 6);
  if (target !== undefined && !Number.isInteger(target)) throw new Error("Invalid field: targetZone");
  return {
    kind: "zone",
    language,
    facts: {
      powerW: num(f, "powerW", 0, 3000),
      zone,
      ...(target !== undefined && { targetZone: target }),
      ...optionalNumbers<ZoneFacts>(f, { targetFromW: [0, 3000], targetToW: [0, 3000] }),
      ...(verdict !== undefined && { verdict: verdict as Verdict }),
    },
  };
}

function freeRequest(f: Record<string, unknown>, language: Language): CoachRequest {
  const question = f.question;
  // The text must already be clean: anything the cleaning would change is refused rather than repaired.
  if (typeof question !== "string" || question.length === 0 || question.length > MAX_QUESTION_LENGTH || cleanQuestion(question) !== question) {
    throw new Error("Invalid field: question");
  }
  return {
    kind: "free",
    language,
    facts: {
      question,
      maxPower1minW: num(f, "maxPower1minW", 0, 3000),
      maxPower5minW: num(f, "maxPower5minW", 0, 3000),
      maxPower20minW: num(f, "maxPower20minW", 0, 3000),
      ...optionalNumbers<FreeFacts>(f, { maxPowerToFinishW: [0, 3000], holdCurrentS: [0, MAX_DURATION_S] }),
    },
  };
}

function aheadRequest(f: Record<string, unknown>, language: Language): CoachRequest {
  const features = f.features;
  if (!Array.isArray(features) || features.length > MAX_FEATURES) throw new Error("Invalid field: features");
  return {
    kind: "ahead",
    language,
    facts: {
      withinKm: num(f, "withinKm", 0, 100),
      features: features.map((item): AheadFeatureFacts => {
        const g = record(item, "features");
        if (!FEATURE_KINDS.includes(g.kind as AheadFeatureFacts["kind"])) throw new Error("Invalid field: kind");
        const estS = optNum(g, "estS", 0, MAX_DURATION_S);
        return {
          kind: g.kind as AheadFeatureFacts["kind"],
          inKm: num(g, "inKm", 0, 100),
          lengthKm: num(g, "lengthKm", 0, 100),
          gradePct: num(g, "gradePct", -40, 40),
          ...(estS !== undefined && { estS }),
        };
      }),
      ...optionalNumbers<AheadFacts>(f, { finishInKm: [0, 100], powerW: [0, 3000] }),
    },
  };
}
