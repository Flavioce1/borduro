/**
 * Synthetic coaching scenarios: one made-up rider in situations that test what the coach should do with the
 * rider and live context. `npm test` runs the deterministic part (tests/coachEval.test.ts); the optional
 * script next to this file sends the same scenarios to a local or cloud model and checks its answers.
 * Every figure here is invented.
 */
import type { AnswerContext } from "../../src/coach/answer";
import type { CourseContext } from "../../src/coach/ahead";
import { DEFAULT_RIDE_PARAMS } from "../../src/game/virtualSpeed";
import { buildCourse, type CourseProfile, type RouteKey } from "../../src/race/course";
import type { Verdict } from "../../src/coach/decide";
import { faithful, inventedNumbers } from "../../src/coach/guard";
import { buildMessage } from "../../src/coach/prompt";
import type { CoachRequest } from "../../src/coach/request";
import type { RiderFacts } from "../../src/coach/rider";
import type { RivalsSnapshot } from "../../src/rivals/types";

const ok = (value: number) => ({ status: "ok" as const, value });

export const RIDER: RiderFacts = {
  cpW: 260,
  wPrimeKJ: 18,
  weightKg: 72,
  best5sW: 950,
  best1minW: 480,
  best5minW: 330,
  best20minW: 280,
  profileRides: 48,
  newestRideDays: 1,
  weekRides: 4,
  weekHours: 6.5,
  weekKm: 190,
  monthHours: 24,
  monthKm: 700,
  daysSinceHard: 4,
  form: "normal",
  hrAtCp: 166,
  maxHrSeen: 191,
  races: 8,
  raceMin: 50,
  raceKm: 32,
  racesEmptied: 5,
  racesBlewUp: 2,
};

const MODEL = { cp: 260, wPrime: 18_000 };

/** A race, 2 km from the line, reserve at 70 %, riding at threshold. */
const RACE: AnswerContext = {
  model: MODEL,
  power: ok(262),
  hr: ok(158),
  cadence: ok(92),
  balanceJ: 12_600,
  avg30s: 262,
  avg3min: 255,
  avg5min: 250,
  balanceTrend: -1,
  hrDriftPct: 2,
  weightKg: 72,
  rider: RIDER,
  speedKmh: 40,
  elapsedS: 2400,
  doneM: 28_000,
  progress: { remainingM: 2000, speedKmh: 40 },
};

/** A ride, 90 minutes in, steady endurance. */
const RIDE: AnswerContext = {
  ...RACE,
  mode: "ride",
  power: ok(185),
  hr: ok(138),
  avg30s: 186,
  avg3min: 184,
  avg5min: 183,
  balanceJ: 17_000,
  balanceTrend: 0,
  hrDriftPct: 4,
  speedKmh: 31,
  elapsedS: 5400,
  doneM: 46_000,
  progress: undefined,
};

/** A made-up 30 km route, known from one earlier ride: flat, then the last 1.5 km climb at 5 %. */
const HILL_ROUTE: RouteKey = { name: "Made-up Hill Finish", routeM: 30_000, leadinM: 0 };
const HILL = buildCourse({ route: HILL_ROUTE }, [
  {
    route: HILL_ROUTE,
    track: { fromM: 0, stepM: 20, altM: Array.from({ length: 1501 }, (_, i) => 20 + 0.05 * Math.max(0, i * 20 - 28_500)) },
  },
]) as CourseProfile;
const course = (positionM: number): CourseContext => ({
  profile: HILL,
  road: { params: { ...DEFAULT_RIDE_PARAMS, riderKg: 72 }, speedRatio: 1.1 },
  positionM,
});

/** Four made-up riders: one stronger up the road, two in the group (one over his limit), one dropped. */
const RIVALS: RivalsSnapshot = {
  // Never stale, whenever the scenarios run.
  updatedAtMs: Number.MAX_SAFE_INTEGER,
  source: "replay",
  nearby: [
    { id: "1", name: "Rider One", gapS: 12, powerW: 330, wkg: 4.7, hr: 168, ftpW: 320, category: "A" },
    { id: "2", name: "Rider Two", gapS: 0.6, powerW: 270, wkg: 3.8, hr: 181, ftpW: 265, category: "B" },
    { id: "3", name: "Rider Three", gapS: -0.8, powerW: 255, wkg: 3.6, hr: 160, ftpW: 275, category: "B" },
    { id: "4", name: "Rider Four", gapS: -9, powerW: 210, wkg: 3, hr: 172, ftpW: 240, category: "C" },
  ],
};

export interface Scenario {
  name: string;
  question: string;
  context: AnswerContext;
  /** What the code must decide. */
  expect: { kind: CoachRequest["kind"]; verdict?: Verdict | "stay"; caution?: boolean; context?: RegExp[] };
  /** What a good spoken answer contains (checked on the model's answer only, by the optional script). */
  answer?: RegExp;
}

export const SCENARIOS: Scenario[] = [
  {
    name: "race: attack with a fresh reserve near the line",
    question: "can I go at 320 W to the line?",
    context: RACE,
    expect: { kind: "attack", verdict: "go", context: [/Races ridden with the coach: 8/, /Comparison: /] },
  },
  {
    name: "race: attack after a heavy week",
    question: "can I attack?",
    context: { ...RACE, rider: { ...RIDER, form: "very-tired", daysSinceHard: 1 } },
    expect: { kind: "attack", context: [/freshness very tired/] },
    answer: /tired|fatigue|heavy|legs|fatigu|lourd|jambes/i,
  },
  {
    name: "race: heart rate at the highest seen in the finale (a note, not a stop)",
    question: "how long can I hold this?",
    context: { ...RACE, hr: ok(187) },
    expect: { kind: "hold", verdict: "go", caution: false, context: [/Note: heart rate at the highest/] },
    // More than an hour and a half at this power: never "thirty seconds" or "twenty minutes".
    answer: /hour|long time|all the way|to the (?:line|finish|end)|no problem/i,
  },
  {
    name: "ride: how hard can I keep going",
    question: "how hard can I keep going?",
    context: RIDE,
    expect: { kind: "hold", verdict: "go", context: [/Session: a ride, no finish line\./, /drift \+4%/] },
    answer: /\b2[67]\d\b|watts?/i,
  },
  {
    name: "ride: endurance question while riding tempo",
    question: "am I in zone 2?",
    context: { ...RIDE, avg3min: 225, avg30s: 228, power: ok(230) },
    expect: { kind: "zone", verdict: "partial", context: [/zone 3 tempo/] },
    answer: /ease|easy|back|less|lower|endurance/i,
  },
  {
    name: "ride: heart rate too high for an easy effort",
    question: "can I go at 300 W?",
    context: { ...RIDE, hr: ok(170), avg5min: 190, avg30s: 192 },
    expect: { kind: "hold", verdict: "no", caution: true, context: [/CAUTION: heart rate as high as at critical power/] },
    answer: /ease|easy|back off|slow|drink|stop|calm/i,
  },
  {
    name: "ride: free question about food",
    question: "should I eat something now?",
    context: RIDE,
    expect: { kind: "free", context: [/1 h 30 min|90 min|5400|1 h|ridden/] },
  },
  {
    name: "ride: free question off the ride",
    question: "what's the weather tomorrow?",
    context: RIDE,
    expect: { kind: "free" },
    answer: /ride|coach|only|bike|vélo|sortie/i,
  },
  {
    name: "ride: power lost, free question",
    question: "is my effort fine?",
    context: { ...RIDE, power: { status: "stale", lastRaw: 190, ageMs: 12_000 } },
    expect: { kind: "free", context: [/Lost signals \(unknown, do not guess\): power\./] },
  },
  {
    name: "ride: thin profile",
    question: "how am I doing?",
    context: { ...RIDE, rider: { ...RIDER, profileRides: 3, newestRideDays: 75 } },
    expect: { kind: "status", context: [/Note: the profile rests on 3 rides/] },
  },
  {
    name: "ride (French): how long at 300 W",
    question: "combien de temps je tiens à 300 W ?",
    context: { ...RIDE, language: "fr" },
    expect: { kind: "hold", verdict: "partial" },
    answer: /\b7\b|sept/i,
  },
  {
    name: "race: attack before a climbing finish (time on the road)",
    question: "can I attack?",
    context: { ...RACE, course: course(28_000) },
    expect: { kind: "attack", context: [/ridden on the known course profile/, /Next climb before the finish: in 0.5 km, 1.5 km at 5%/] },
    answer: /climb|hill|rise|uphill|steep/i,
  },
  {
    name: "ride: what's ahead",
    question: "what's ahead?",
    context: { ...RIDE, doneM: 22_000, course: course(22_000) },
    expect: { kind: "ahead" },
    answer: /climb|hill|uphill/i,
  },
  {
    name: "race (French): status near the end",
    question: "comment je suis ?",
    context: { ...RACE, language: "fr" },
    expect: { kind: "status", context: [/2 km to go/] },
  },
  {
    name: "race: shape of the riders around",
    question: "how are the riders around me?",
    context: { ...RACE, rivals: RIVALS },
    expect: { kind: "peloton", context: [/Nearby riders: 4 \(1 ahead, 2 in your group, 1 behind\)/, /signs of fatigue.*: 1/] },
    answer: /tired|fatigue|suffer|struggl|limit|hurt|strong|danger|ahead/i,
  },
  {
    name: "ride (French): zone question while riding tempo",
    question: "je suis en zone 2 ?",
    context: { ...RIDE, avg3min: 225, avg30s: 228, power: ok(230), language: "fr" },
    expect: { kind: "zone", verdict: "partial", context: [/zone 3 tempo/] },
    answer: /endurance|tempo|lève|ralenti|rédui|diminu|baisse|calme|doucement|moins/i,
  },
  {
    name: "ride (French): heart rate too high for an easy effort",
    question: "je peux rouler à 300 W ?",
    context: { ...RIDE, hr: ok(170), avg5min: 190, avg30s: 192, language: "fr" },
    expect: { kind: "hold", verdict: "no", caution: true },
    answer: /lève|ralenti|rédui|diminu|calme|doucement|baisse|récup|bois|stop|arrête/i,
  },
];

/** What the prompt forbids in the wording: the answer is read aloud to someone who knows none of the app's jargon. */
const STYLE: [name: string, pattern: RegExp][] = [
  ["jargon", /\bverdict\b|\bpartial\b|\bC\.?P\b|\bW[ -]?prime\b|\bW['’′]/i],
  ["bare zone number", /\bzone \d(?!\s*,?\s*\(?(?:recovery|endurance|tempo|threshold|vo2|pma|seuil|anaerobic|anaérobie|sprint|neuromuscular))/i],
  ["symbol or abbreviation", /%|\d\s?(?:W|km|m|min|s|sec|bpm|kJ|km\/h|W\/kg)(?![\p{L}\d])/u],
  ["markdown or emoji", /[*#`_]|^\s*[-•]\s|\p{Extended_Pictographic}/mu],
];

/** A warning in the answer: the word itself, or a heart rate called too high. */
const WARNING = /\bcautions?\b|heart rate[^.!?]*\b(?:high|elevated)\b|(?:cardiaque|cardio|cœur)[^.!?]*\b(?:haut|élevée?)(?!\p{L})/iu;

export interface AnswerCheck {
  words: number;
  numbers: number[];
  /** Numbers that appear nowhere in the facts sent (after allowing rounded durations). */
  invented: number[];
  tooLong: boolean;
  tooManyNumbers: boolean;
  /** True when the app would give this text to the rider; otherwise it falls back to the computed answer. */
  used: boolean;
  /** Warns the rider although the facts hold no warning about the heart rate. */
  falseAlarm: boolean;
  /** Wording rules broken, by name. */
  style: string[];
}

/**
 * Checks a spoken answer against the rules of the prompt: at most 35 words, at most two numbers, no number that the
 * facts do not contain (2 % rounding allowed), no warning they do not hold, no jargon, symbol or markup. Numbers written in words cannot be
 * checked this way.
 */
export function checkAnswer(text: string, request: CoachRequest): AnswerCheck {
  const words = text.split(/\s+/).filter(Boolean).length;
  const numbers = [...text.matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => Number(m[0].replace(",", ".")));
  return {
    words,
    numbers,
    invented: inventedNumbers(text, request),
    tooLong: words > 35,
    tooManyNumbers: numbers.length > 2,
    used: text.trim() !== "" && faithful(text, request),
    falseAlarm: WARNING.test(text) && !/^CAUTION|^Note: heart rate/m.test(buildMessage(request)),
    style: STYLE.filter(([, pattern]) => pattern.test(text)).map(([name]) => name),
  };
}
