import type { Reading } from "../sensors/liveReadings";
import type { AheadFeatureFacts } from "./ahead";
import type { FinishBasis } from "./decide";
import type { RiderFacts } from "./rider";

/**
 * The ride as it is right now, sent with every question. Rounded measurements only.
 * A signal that was there and is now stale or implausible is listed in `lost`, never filled in.
 */
export interface LiveFacts {
  /** Power now, and averaged over 30 s, 3 min and 5 min (the 5-minute average only feeds the cautions). */
  powerW?: number;
  avg30sW?: number;
  avg3minW?: number;
  avg5minW?: number;
  /** Age of the power figures and of the reserve, when they come from the game's file instead of a sensor. */
  powerAgeS?: number;
  /** W′ balance in percent, and its change over the last minute in points (negative: draining). */
  balancePercent: number;
  balanceTrend?: number;
  hr?: number;
  /** Heart rate now vs minutes 5–10 of the ride at the same power, in percent (see RaceSession.hrDriftPercent). */
  hrDriftPct?: number;
  cadenceRpm?: number;
  speedKmh?: number;
  elapsedS?: number;
  doneKm?: number;
  /** Race only: distance and estimated time to the finish. */
  remainingKm?: number;
  remainingS?: number;
  /** How remainingS was estimated: ridden on the known profile ("course") or distance ÷ recent speed ("speed"). */
  finishBasis?: FinishBasis;
  /** The next climb on a known route (before the finish in a race): km to its start (0 on it), its length and grade. */
  climbInKm?: number;
  climbKm?: number;
  climbPct?: number;
  /** Gradient of the last 200 m ridden, from the game's activity file (up to a minute old). */
  gradePct?: number;
  lost?: Signal[];
}

export type Signal = "power" | "hr" | "cadence";
export const SIGNALS: readonly Signal[] = ["power", "hr", "cadence"];

/** Longest duration (s) allowed in coach requests. */
export const MAX_DURATION_S = 86_400;
export const BALANCE_PERCENT_BOUNDS = [-1000, 100] as const;
/** A profile read from easy rides only is far too low: a hard race then goes under the floor, and must still get an answer. */
export const boundedBalance = (percent: number) =>
  Math.min(BALANCE_PERCENT_BOUNDS[1], Math.max(BALANCE_PERCENT_BOUNDS[0], Math.round(percent)));
export const LIVE_BOUNDS = {
  powerW: [0, 3000],
  avg30sW: [0, 3000],
  avg3minW: [0, 3000],
  avg5minW: [0, 3000],
  powerAgeS: [0, 600],
  balanceTrend: [-1000, 200],
  hr: [30, 250],
  hrDriftPct: [-100, 200],
  cadenceRpm: [0, 250],
  speedKmh: [0, 150],
  elapsedS: [0, MAX_DURATION_S],
  doneKm: [0, 2000],
  remainingKm: [0, 2000],
  remainingS: [0, MAX_DURATION_S],
  climbInKm: [0, 100],
  climbKm: [0, 100],
  climbPct: [0, 40],
  gradePct: [-40, 40],
} as const;

/**
 * Power zones (Coggan's seven-zone model without the neuromuscular zone, applied to critical power instead of FTP).
 * Upper bounds as a fraction of CP.
 */
const ZONES: readonly { upTo: number; name: string; nameFr: string }[] = [
  { upTo: 0.55, name: "recovery", nameFr: "récupération" },
  { upTo: 0.75, name: "endurance", nameFr: "endurance" },
  { upTo: 0.9, name: "tempo", nameFr: "tempo" },
  { upTo: 1.05, name: "threshold", nameFr: "seuil" },
  { upTo: 1.2, name: "VO2 max", nameFr: "PMA" },
  { upTo: Number.POSITIVE_INFINITY, name: "anaerobic", nameFr: "anaérobie" },
];

/** Zone 1 to 6 of a power, relative to CP. */
export function zoneOf(powerW: number, cpW: number): number {
  const ratio = powerW / cpW;
  return ZONES.findIndex((z) => ratio <= z.upTo) + 1;
}

export function zoneName(zone: number, language: "en" | "fr" = "en"): string {
  const z = ZONES[Math.min(Math.max(zone, 1), ZONES.length) - 1] as (typeof ZONES)[number];
  return language === "fr" ? z.nameFr : z.name;
}

/** Power range of a zone, in watts (the top zone has no upper bound). */
export function zoneRange(zone: number, cpW: number): { fromW: number; toW?: number } {
  const i = Math.min(Math.max(zone, 1), ZONES.length) - 1;
  const lower = i === 0 ? 0 : (ZONES[i - 1] as (typeof ZONES)[number]).upTo;
  const upper = (ZONES[i] as (typeof ZONES)[number]).upTo;
  return { fromW: Math.round(lower * cpW), ...(Number.isFinite(upper) && { toW: Math.round(upper * cpW) }) };
}

/** The power that best describes the current effort: the 3-minute average, else 30 s, else now. */
export function effortPower(live: LiveFacts): number | undefined {
  return live.avg3minW ?? live.avg30sW ?? live.powerW;
}

export type Caution = "hr-near-max" | "hr-high-for-power" | "cardiac-drift";

/** Heart rate at or above this share of the highest heart rate seen in the history. */
const NEAR_MAX_SHARE = 0.97;
/** Riding easy (5 min and 30 s under 80 % and 85 % of CP) with the heart rate of a threshold effort. */
const EASY_5MIN_OF_CP = 0.8;
const EASY_30S_OF_CP = 0.85;
/**
 * Heart rate up 10 % on the start of the ride for the same power. No study sets the limit: in 82,303 marathon runners
 * 10 % is where the drift stops being called low (Smyth et al. 2022). See docs/PHYSIOLOGY.md.
 */
const DRIFT_ALERT_PCT = 10;

/**
 * Warning signs, decided by the code from the facts. Heat, dehydration, illness or deep fatigue all show as a heart
 * rate too high for the power; the coach cannot tell them apart, so it only says to ease off.
 */
export function cautions(live: LiveFacts | undefined, rider: RiderFacts | undefined): Caution[] {
  if (!live || live.hr === undefined) return [];
  const out: Caution[] = [];
  if (rider?.maxHrSeen !== undefined && live.hr >= NEAR_MAX_SHARE * rider.maxHrSeen) out.push("hr-near-max");
  if (
    rider?.hrAtCp !== undefined &&
    live.hr >= rider.hrAtCp &&
    live.avg5minW !== undefined &&
    live.avg30sW !== undefined &&
    live.avg5minW <= EASY_5MIN_OF_CP * rider.cpW &&
    live.avg30sW <= EASY_30S_OF_CP * rider.cpW
  ) {
    out.push("hr-high-for-power");
  }
  if (live.hrDriftPct !== undefined && live.hrDriftPct >= DRIFT_ALERT_PCT) out.push("cardiac-drift");
  return out;
}

/**
 * Without a power meter, power comes from the game's activity file, written about every 40 s: between two writes the
 * last figure is too old to be called "now", but nothing is lost, and the averages up to it are still worth an answer
 * that says how old they are. Undefined when power is fresh, or really lost.
 */
export function filePowerAgeS(power: Reading): number | undefined {
  return power.status === "stale" && power.fileActive && power.ageMs !== undefined ? Math.round(power.ageMs / 1000) : undefined;
}

/** Live facts from the readings and the session; values that are not "ok" are left out, lost ones are listed. */
export function buildLiveFacts(input: {
  power: Reading;
  hr?: Reading;
  cadence?: Reading;
  balancePercent: number;
  balanceTrend?: number;
  avg30s?: number;
  avg3min?: number;
  avg5min?: number;
  hrDriftPct?: number;
  speedKmh?: number;
  elapsedS?: number;
  doneM?: number;
  remainingM?: number;
  remainingS?: number;
  finishBasis?: FinishBasis;
  climb?: AheadFeatureFacts;
  gradePct?: number;
  /** For an answer, which can say how old the game file's power is (see filePowerAgeS). Alerts only use fresh power. */
  acceptFilePower?: boolean;
}): LiveFacts {
  const balance = Number.isFinite(input.balancePercent)
    ? boundedBalance(input.balancePercent)
    : 0;
  const facts: LiveFacts = { balancePercent: balance };
  const lost: Signal[] = [];
  const read = (signal: Signal, reading: Reading | undefined): number | undefined => {
    if (!reading) return undefined;
    if (reading.status === "ok") return reading.value;
    if (input.acceptFilePower && reading.fileActive) return undefined;
    if (reading.status === "stale" || reading.status === "aberrant") lost.push(signal);
    return undefined;
  };
  const power = read("power", input.power);
  const hr = read("hr", input.hr);
  const cadence = read("cadence", input.cadence);
  const set = (key: keyof LiveFacts, value: number | undefined, digits = 0) => {
    if (value === undefined || !Number.isFinite(value)) return;
    const f = 10 ** digits;
    const rounded = Math.round(value * f) / f;
    const bounds = LIVE_BOUNDS[key as keyof typeof LIVE_BOUNDS];
    if (bounds && (rounded < bounds[0] || rounded > bounds[1])) return;
    (facts as unknown as Record<string, number>)[key] = rounded;
  };
  set("powerW", power);
  // Averages describe the last seconds of power: without a fresh power reading they describe the past.
  const powerAgeS = input.acceptFilePower ? filePowerAgeS(input.power) : undefined;
  set("powerAgeS", powerAgeS);
  if (power !== undefined || powerAgeS !== undefined) {
    set("avg30sW", input.avg30s);
    set("avg3minW", input.avg3min);
    set("avg5minW", input.avg5min);
    set("balanceTrend", input.balanceTrend);
  }
  set("hr", hr);
  if (hr !== undefined) set("hrDriftPct", input.hrDriftPct);
  set("cadenceRpm", cadence);
  set("speedKmh", input.speedKmh);
  set("elapsedS", input.elapsedS);
  if (input.doneM !== undefined && input.doneM >= 0) set("doneKm", input.doneM / 1000, 1);
  if (input.remainingM !== undefined && input.remainingM >= 0) set("remainingKm", input.remainingM / 1000, 1);
  if (input.remainingS !== undefined && input.remainingS > 0) {
    set("remainingS", input.remainingS);
    if (input.finishBasis && facts.remainingS !== undefined) facts.finishBasis = input.finishBasis;
  }
  if (input.climb) {
    set("climbInKm", input.climb.inKm, 1);
    set("climbKm", input.climb.lengthKm, 1);
    set("climbPct", input.climb.gradePct, 1);
  }
  set("gradePct", input.gradePct, 1);
  if (lost.length > 0) facts.lost = lost;
  return facts;
}

/** "Am I in the right zone?": the zone of the current effort, and of the zone asked about, if any. */
export interface ZoneFacts {
  /** Effort power (3-minute average when available) and its zone. */
  powerW: number;
  zone: number;
  /** Zone named in the question ("zone 2", "endurance") and its range in watts. */
  targetZone?: number;
  targetFromW?: number;
  targetToW?: number;
  /** In the target zone: go; one zone off: partial; further: no. Absent without a target. */
  verdict?: "go" | "partial" | "no";
}

export function decideZone(powerW: number, cpW: number, targetZone?: number): ZoneFacts {
  const zone = zoneOf(powerW, cpW);
  const facts: ZoneFacts = { powerW: Math.round(powerW), zone };
  if (targetZone !== undefined) {
    const range = zoneRange(targetZone, cpW);
    const off = Math.abs(zone - targetZone);
    facts.targetZone = targetZone;
    facts.targetFromW = range.fromW;
    if (range.toW !== undefined) facts.targetToW = range.toW;
    facts.verdict = off === 0 ? "go" : off === 1 ? "partial" : "no";
  }
  return facts;
}

/**
 * The cautions that override a decision to push. A heart rate too high for an easy effort is a warning sign
 * (heat, illness, dehydration) anywhere. A heart rate at the highest ever seen is expected in a race finale,
 * so it only overrides in a ride, where there is no reason to ride at the limit.
 */
export function stopCaution(list: readonly Caution[], mode: "race" | "ride"): Caution | undefined {
  if (list.includes("hr-high-for-power")) return "hr-high-for-power";
  if (mode === "ride" && list.includes("hr-near-max")) return "hr-near-max";
  return undefined;
}
