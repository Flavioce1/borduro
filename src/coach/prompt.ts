import type { BridgeFacts } from "../rivals/assessBridge";
import type { PelotonFormFacts } from "../rivals/assessPelotonForm";
import type { RivalFacts } from "../rivals/assessRival";
import type { AheadFacts } from "./ahead";
import { withoutFinish, type CoachFacts, type FinishBasis } from "./decide";
import type { FreeFacts } from "./free";
import { wordFacts } from "./factWording";
import type { HoldFacts } from "./hold";
import type { Language } from "./language";
import { cautions, effortPower, stopCaution, zoneName, zoneOf, type ZoneFacts } from "./live";
import type { CoachRequest, Mode } from "./request";
import type { RiderFacts } from "./rider";
import type { StatusFacts } from "./status";

const ANSWER_LANGUAGE: Record<Language, string> = {
  en: "You answer in English, the way a coach talks to a rider on the team radio, with contractions and plain words.",
  fr: [
    "You answer in French, the way a French directeur sportif talks to a rider on the team radio:",
    "say \"tu\", use everyday spoken French, with short common words and no English words.",
  ].join(" "),
};

/**
 * Instructions for the model. The facts stay in English whatever the language:
 * only the answer is written in the rider's language. The answer is read aloud by a speech voice,
 * so it is written for the ear: short sentences, plain words, units in full, few numbers.
 * There is no example answer, nor example words: small local models copied the answer, figures included, and put the
 * words in most of theirs (see scripts/coach-eval). For the same reason the rule about warnings is
 * only there when the facts hold one (`warned`): small models read it as a warning to give, and told rested riders that
 * their heart rate was too high.
 */
export function systemPrompt(language: Language = "en", warned = true): string {
  return [
    `You are the rider's coach, speaking in their earpiece during a bike race or a training ride. ${ANSWER_LANGUAGE[language]}`,
    "Sound like a calm, confident person, not a report: give the decision first, then the one reason that matters, then what to do.",
    "One to three short sentences, 35 words at most.",
    "Your words are read aloud: write units in full (watts, minutes, seconds, percent, kilometers), no symbols, abbreviations or brackets.",
    "Say two numbers at most in the whole answer, durations and percentages included: pick the ones that matter. Say durations the way people do (about seven minutes, a minute and a half, just over an hour) and never give seconds beyond two minutes; quote powers, percentages and distances exactly.",
    "You receive FACTS that are already computed. You do not recompute anything and you never invent a number: every number you say comes from the facts (rounding a duration is fine).",
    "The facts also describe the rider (best efforts, recent training, usual heart rate) and the ride right now. Use at most one of these, the one that changes the advice: a comparison with their best efforts, their freshness, or their heart rate against what is usual for them.",
    ...(warned
      ? ["A CAUTION line overrides everything: tell the rider in your own words to ease off, first, and never encourage a harder effort."]
      : []),
    "A lost signal is unknown: never give a number for it.",
    "In a ride there is no finish line: talk about time and intensity, not the finish.",
    "Times ahead are estimates: say about. If the rider asks what is ahead, describe it; otherwise mention the road ahead only if it changes the advice.",
    "For a free question, answer from the facts only; if they do not cover it, say so in a few words; if it is not about the ride (weather, news, anything else), say you only coach the ride and never make up an answer.",
    "Never say verdict, partial, CP, W prime or zone numbers alone; call W prime the reserve and name zones by their name.",
    "Start straight with the answer: no greeting, no repeat of the question.",
    "No lists, no markdown, no emoji.",
  ].join(" ");
}

export const SYSTEM_PROMPT = systemPrompt("en");

const fmtDuration = (s: number) => {
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return m > 0 ? `${m} min ${r} s` : `${r} s`;
};

const BASIS: Record<FinishBasis, string> = { course: "ridden on the known course profile", speed: "at the current speed" };
const timeLeft = (s: number, basis: FinishBasis | undefined) => `about ${fmtDuration(s)}${basis ? ` (${BASIS[basis]})` : ""}`;

/** Said last, where small models follow it best. */
const reminder = (language: Language) =>
  `Answer the rider now${language === "fr" ? " in French" : ""}: one to three short sentences, two numbers at most, every unit in full words.`;

const TIRED = { tired: "you are tired from recent training", "very-tired": "you are very tired after heavy training" } as const;

/**
 * The one reason worth giving with the decision, chosen here rather than left to the model to find among the facts:
 * a warning, then a lost power signal, the rider's freshness, and the climb before the finish.
 */
function mainPoint(r: CoachRequest): string | undefined {
  const { rider, live } = r;
  if (r.kind === "ahead") {
    const next = r.facts.features[0];
    if (!next) return undefined;
    const what = `a ${next.kind} of ${next.estS !== undefined ? `about ${fmtDuration(next.estS)}` : `${next.lengthKm} km`}`;
    return next.inKm === 0 ? `you are on ${what}` : `${what} starts in ${next.inKm} km`;
  }
  if (r.kind === "peloton") {
    const { fatiguedCount: tired, nearbyCount: all } = r.facts;
    return tired === 0 ? "none of the riders around shows signs of fatigue" : `${tired} of the ${all} riders around ${tired === 1 ? "shows" : "show"} signs of fatigue`;
  }
  if (r.kind === "rival") return undefined;
  if (stopCaution(cautions(live, rider), r.mode ?? "race")) return "your heart rate is too high, ease off now";
  if ((r.kind === "free" || r.kind === "status") && live?.lost?.includes("power")) return "the power signal is lost, so the effort cannot be judged";
  if (r.kind !== "attack" && r.kind !== "bridge" && r.kind !== "hold") return undefined;
  if (rider?.form === "tired" || rider?.form === "very-tired") return TIRED[rider.form];
  if (r.kind === "hold" || live?.climbInKm === undefined) return undefined;
  if (live.climbInKm === 0) return "you are on a climb";
  return `there is a climb ${r.mode === "ride" ? "ahead" : "before the finish"}`;
}

/**
 * Puts the main point with the decision, or right after the question when there is none: at the end of the facts,
 * small models left it out.
 */
function withMainPoint(message: string, point: string | undefined): string {
  if (!point) return message;
  const decided = /^Decision: .*$/m;
  return decided.test(message) ? message.replace(decided, (line) => `${line}, and ${point}`) : message.replace("\n", `\nMain point: ${point}\n`);
}

/**
 * The computed decision, in the words of an answer. Given as "partial" with a legend, small models said "partial" to
 * the rider, or picked another entry of the legend.
 */
const ATTACK_DECISION: Record<CoachFacts["verdict"], string> = {
  go: "yes, it is sustainable",
  partial: "yes, but only",
  no: "no, it is not sustainable",
};
const HOLD_DECISION: Record<HoldFacts["verdict"], string> = {
  go: "yes, for a long time",
  partial: "yes, but only",
  no: "no, it is too hard now",
};
const BRIDGE_DECISION: Record<BridgeFacts["verdict"], string> = {
  bridge: "yes, bridge",
  wait: "wait for a better moment",
  stay: "no, stay in the group",
};
const RIVAL_LEVEL: Record<RivalFacts["level"], string> = {
  stronger: "stronger than you",
  similar: "close to your level",
  weaker: "weaker than you",
  unknown: "unclear, limited data",
};

function paceDecision(verdict: HoldFacts["verdict"], maxPowerW: number): string {
  if (verdict === "go") return `the current effort is fine, you can go up to ${maxPowerW} W`;
  // No power to aim for on a no: it is also the answer when a warning sign says to ease off.
  return verdict === "partial" ? `the current effort is slightly too hard, stay under ${maxPowerW} W` : "the current effort is too hard";
}

function zoneDecision(f: ZoneFacts, target: number): string {
  if (f.zone === target) return "yes, in the zone asked about";
  const off = Math.abs(f.zone - target) === 1 ? "just" : "far";
  if (f.zone > target) return `no, ${off} above it: ease off${f.targetToW !== undefined ? ` to ${f.targetToW} W or less` : ""}`;
  return `no, ${off} below it: push${f.targetFromW !== undefined ? ` to ${f.targetFromW} W or more` : " a little more"}`;
}

/** What the model receives for a request: the instructions that apply to it, and its facts. */
export function buildPrompt(request: CoachRequest): { system: string; user: string } {
  const { language = "en" } = request;
  const message = buildMessage(request);
  const facts = withMainPoint(message, mainPoint(request));
  return {
    system: systemPrompt(language, /^CAUTION/m.test(message)),
    user: `${wordFacts(facts, language)}\n\n${reminder(language)}`,
  };
}

/** User message sent to the model: the facts in plain text, nothing else. */
export function buildUserMessage(f: CoachFacts): string {
  const question =
    f.targetDurationS !== undefined
      ? `Question: can I attack at ${f.targetPower} W for ${fmtDuration(f.targetDurationS)}?`
      : `Question: can I attack at ${f.targetPower} W?`;
  const lines = [
    question,
    `Decision: ${ATTACK_DECISION[f.verdict]}${f.verdict === "partial" ? ` for ${fmtDuration(f.attackSeconds)}` : ""}`,
    ...(withoutFinish(f) ? [] : [`Estimated time remaining: ${timeLeft(f.remainingS, f.finishBasis)}`]),
    `Energy reserve: ${Math.round(f.balancePercent)}%`,
    `Maximum power sustainable ${withoutFinish(f) ? `for ${fmtDuration(f.remainingS)}` : "to the finish"}: ${f.maxPowerToFinish} W`,
  ];
  if (f.profileLikelyLow) lines.push("Note: the reserve is negative, so the profile probably underestimates the rider.");
  return lines.join("\n");
}

/** Message for "how am I doing?". */
export function buildStatusMessage(f: StatusFacts): string {
  const lines = [
    "Question: how am I doing?",
    `Energy reserve: ${Math.round(f.balancePercent)}%`,
    `Critical power (sustainable for a long time): ${f.cp} W`,
  ];
  if (f.avg30s !== undefined) lines.push(`30 s average power: ${f.avg30s} W`);
  if (f.avg5min !== undefined) lines.push(`5 min average power: ${f.avg5min} W`);
  if (f.hr !== undefined) lines.push(`Heart rate: ${Math.round(f.hr)} bpm`);
  if (f.recentWeekKm !== undefined) lines.push(`Volume over the last 7 days (Strava): ${f.recentWeekKm} km`);
  if (f.remainingS !== undefined) lines.push(`Estimated time remaining: ${fmtDuration(f.remainingS)}`);
  if (f.maxPowerToFinish !== undefined) {
    lines.push(`Maximum power sustainable to the finish: ${f.maxPowerToFinish} W`);
  }
  if (f.profileLikelyLow) lines.push("Note: the reserve is negative, so the profile probably underestimates the rider.");
  return lines.join("\n");
}

/** Message for "should I stay here or bridge?". */
export function buildBridgeMessage(f: BridgeFacts): string {
  const lines = [
    "Question: should I stay in my group or bridge to the group ahead?",
    `Decision: ${BRIDGE_DECISION[f.verdict]}`,
    `Gap to the group ahead: ${f.gapS} s (${f.groupSize} rider${f.groupSize > 1 ? "s" : ""})`,
    `Estimated bridging effort: ${f.bridgePowerW} W for ${fmtDuration(f.bridgeSeconds)}`,
    `Current reserve: ${Math.round(f.balancePercent)}%; after bridging: ${Math.round(f.afterBridgeBalancePercent)}%`,
  ];
  if (f.groupAheadPowerW !== undefined) lines.push(`Average power of the group ahead: ${f.groupAheadPowerW} W`);
  if (f.remainingS !== undefined) lines.push(`Estimated time remaining: ${fmtDuration(f.remainingS)}`);
  if (f.profileLikelyLow) lines.push("Note: the reserve is negative, so the profile probably underestimates the rider.");
  return lines.join("\n");
}

/** Message for "how strong is the rider ahead?" or a selected rider. */
export function buildRivalMessage(f: RivalFacts): string {
  const lines = [
    `Question: how strong is this rival (${f.riderLabel}) and what shape are they in?`,
    `Assessment: ${RIVAL_LEVEL[f.level]}`,
    `Gap: ${f.gapS >= 0 ? `+${f.gapS}` : f.gapS} s`,
    `Your critical power: ${f.myCpW} W${f.myCpWkg !== undefined ? ` (${f.myCpWkg} W/kg)` : ""}`,
  ];
  if (f.livePowerW !== undefined) lines.push(`Rival's current power: ${f.livePowerW} W`);
  if (f.liveWkg !== undefined) lines.push(`Rival's current W/kg: ${f.liveWkg} W/kg`);
  if (f.liveHr !== undefined) lines.push(`Rival's current heart rate: ${f.liveHr} bpm`);
  if (f.effortPctFtp !== undefined) lines.push(`Estimated effort: ${f.effortPctFtp}% of their FTP`);
  if (f.category) lines.push(`Public category: ${f.category}`);
  if (f.racingScore !== undefined) lines.push(`Racing Score : ${f.racingScore}`);
  if (f.ftpWkg !== undefined) lines.push(`Estimated public FTP: ${f.ftpWkg} W/kg`);
  if (f.peak5mW !== undefined) lines.push(`Best 5 min power this ride: ${f.peak5mW} W`);
  return lines.join("\n");
}

/** Message for "what shape are the riders around me in?". */
export function buildPelotonMessage(f: PelotonFormFacts): string {
  const lines = [
    "Question: what shape are the riders around me in?",
    `Nearby riders: ${f.nearbyCount} (${f.aheadCount} ahead, ${f.inGroupCount} in your group, ${f.behindCount} behind)`,
    `Riders showing signs of fatigue: ${f.fatiguedCount}`,
    `Energy reserve: ${f.balancePercent}%; your critical power: ${f.myCpW} W${f.myCpWkg !== undefined ? ` (${f.myCpWkg} W/kg)` : ""}`,
  ];
  if (f.avgGroupPowerW !== undefined) {
    lines.push(`Average power of the group: ${f.avgGroupPowerW} W${f.avgGroupWkg !== undefined ? ` (${f.avgGroupWkg} W/kg)` : ""}`);
  }
  if (f.strongestPowerW !== undefined || f.strongestWkg !== undefined) {
    const wkg = f.strongestWkg !== undefined ? `${f.strongestWkg} W/kg` : undefined;
    const known = [
      f.strongestGapS !== undefined ? `gap ${f.strongestGapS} s` : undefined,
      f.strongestPowerW !== undefined ? `${f.strongestPowerW} W${wkg ? ` (${wkg})` : ""}` : wkg,
      f.strongestCategory ? `cat. ${f.strongestCategory}` : undefined,
      f.strongestEffortPct !== undefined ? `at ${f.strongestEffortPct}% FTP` : undefined,
    ];
    lines.push(`Most dangerous rider: ${known.filter(Boolean).join(", ")}`);
  }
  return lines.join("\n");
}

/** Message for "how long can I hold this?" and "how hard can I keep going?". */
export function buildHoldMessage(f: HoldFacts, balancePercent = 0): string {
  const lines: string[] = [];
  if (f.maxPowerW !== undefined && f.durationS !== undefined) {
    lines.push(
      `Question: how hard can I keep going${f.durationAssumed ? "" : ` for ${fmtDuration(f.durationS)}`}?`,
      `Highest power sustainable for ${fmtDuration(f.durationS)}${f.durationAssumed ? " (horizon chosen by the coach)" : ""}: ${f.maxPowerW} W`,
      `Current effort (30 s): ${f.powerW} W`,
      `Decision: ${paceDecision(f.verdict, f.maxPowerW)}`,
    );
  } else {
    lines.push(
      f.current ? `Question: how long can I hold my current effort (${f.powerW} W over 30 s)?` : `Question: how long can I hold ${f.powerW} W?`,
      `Decision: ${HOLD_DECISION[f.verdict]}${f.verdict === "partial" ? ` for ${f.holdS === undefined ? "a limited time" : fmtDuration(f.holdS)}` : ""}`,
    );
  }
  if (f.holdS === undefined) lines.push(`At ${f.powerW} W the reserve does not run down: the limit is fatigue and fueling, not the reserve`);
  // Above the best sprint, no reserve runs out: "empty in 0 seconds" would tell a rested rider that theirs is gone.
  else if (f.holdS === 0 && balancePercent > 0) lines.push(`${f.powerW} W is more than the rider can hold, even for a few seconds`);
  else lines.push(holdTime(`${f.powerW} W`, f.holdS));
  return lines.join("\n");
}

/** Message for "am I in the right zone?". */
export function buildZoneMessage(f: ZoneFacts): string {
  const lines = [
    `Question: am I in ${f.targetZone === undefined ? "the right zone" : `zone ${f.targetZone} (${zoneName(f.targetZone)})`}?`,
    `Current effort: ${f.powerW} W, zone ${f.zone} (${zoneName(f.zone)})`,
  ];
  if (f.targetZone !== undefined) {
    const range = f.targetToW !== undefined ? `${f.targetFromW} to ${f.targetToW} W` : `above ${f.targetFromW} W`;
    lines.push(`Zone asked about: zone ${f.targetZone} (${zoneName(f.targetZone)}), ${range}`);
    if (f.verdict) lines.push(`Decision: ${zoneDecision(f, f.targetZone)}`);
  }
  lines.push("Zones are Coggan's, relative to critical power.");
  return lines.join("\n");
}

/** Message for "what's ahead?": the climbs and descents found on the known profile, nothing else. */
export function buildAheadMessage(f: AheadFacts): string {
  const lines = ["Question: what's ahead on the road?"];
  lines.push(`Profile read over the next ${f.withinKm} km${f.finishInKm !== undefined ? `, finish in ${f.finishInKm} km` : ""} (from the rider's earlier rides on this route).`);
  if (f.features.length === 0) lines.push("No climb or descent steeper than 2% and longer than 300 m.");
  for (const c of f.features) {
    const time = c.estS !== undefined ? `, about ${fmtDuration(c.estS)} at the current effort` : "";
    const where = c.inKm === 0 ? "already on it" : `in ${c.inKm} km`;
    lines.push(`${c.kind === "climb" ? "Climb" : "Descent"} ${where}: ${c.lengthKm} km at ${Math.abs(c.gradePct)}%${time}`);
  }
  return lines.join("\n");
}

/** How long an effort can last. The rider's best short efforts, or fatigue, can stop it with reserve left: "until the
 * reserve is empty" is only said of a reserve that is. */
function holdTime(effort: string, seconds: number): string {
  return seconds === 0 ? `Time until the reserve is empty at ${effort}: 0 seconds` : `Longest time at ${effort} from now: ${fmtDuration(seconds)}`;
}

/** Message for a question the rules do not recognize: the rider's words, and numbers computed for any answer. */
export function buildFreeMessage(f: FreeFacts): string {
  const lines = [
    `Question (the rider's own words): "${f.question}"`,
    `Highest power from the current reserve: ${f.maxPower1minW} W for 1 min, ${f.maxPower5minW} W for 5 min, ${f.maxPower20minW} W for 20 min`,
  ];
  if (f.maxPowerToFinishW !== undefined) lines.push(`Maximum power sustainable to the finish: ${f.maxPowerToFinishW} W`);
  if (f.holdCurrentS !== undefined) lines.push(holdTime("the current effort", f.holdCurrentS));
  return lines.join("\n");
}

const FORM_TEXT: Record<NonNullable<RiderFacts["form"]>, string> = {
  fresh: "fresh (rested compared with the usual training)",
  normal: "normal",
  tired: "tired (recent training heavier than usual)",
  "very-tired": "very tired (much heavier training than usual lately)",
};

const pct = (part: number, whole: number) => Math.round((part / whole) * 100);

/** "320 W: above your 5 min best (311 W), below your 1 min best (420 W)". Computed here, never by the model. */
export function compareWithBests(powerW: number, r: RiderFacts): string | undefined {
  const all: [string, number | undefined][] = [
    ["20 min", r.best20minW],
    ["5 min", r.best5minW],
    ["1 min", r.best1minW],
    ["5 s", r.best5sW],
  ];
  // Longest duration first: the best powers go up as the duration goes down.
  const bests = all.filter((b): b is [string, number] => b[1] !== undefined && b[1] > 0);
  if (bests.length === 0) return undefined;
  const near = bests.find(([, w]) => Math.abs(powerW - w) <= 0.03 * w);
  if (near) return `${powerW} W is your ${near[0]} best (${near[1]} W)`;
  const below = bests.filter(([, w]) => w > powerW).at(0);
  const above = [...bests].reverse().find(([, w]) => w < powerW);
  const parts = [
    above && `above your ${above[0]} best (${above[1]} W)`,
    below && `below your ${below[0]} best (${below[1]} W)`,
  ].filter(Boolean);
  return parts.length > 0 ? `${powerW} W is ${parts.join(", ")}` : undefined;
}

const CAUTION_TEXT = {
  "hr-high-for-power": "heart rate as high as at critical power while riding easy: a sign of heat, dehydration, illness or deep fatigue",
  "hr-near-max": "heart rate at the highest seen in the rider's history",
  "cardiac-drift": "heart rate drifting up for the same power since the start (heat or dehydration)",
} as const;

/** The power the question is about, to compare with the rider's bests. */
function questionPower(r: CoachRequest): number | undefined {
  if (r.kind === "attack") return r.facts.targetPower;
  if (r.kind === "hold") return r.facts.maxPowerW ?? r.facts.powerW;
  if (r.kind === "zone") return r.facts.powerW;
  return undefined;
}

/**
 * Small models called an ordinary heart rate high when asked for a decision, and took the rider's own for that of the
 * riders around: for those questions it is only sent when it holds a warning.
 */
function heartRateMatters(r: CoachRequest): boolean {
  if (r.kind === "peloton" || r.kind === "rival") return false;
  const deciding = r.kind === "attack" || r.kind === "bridge" || r.kind === "hold";
  return !deciding || cautions(r.live, r.rider).length > 0;
}

/**
 * The context block: the rider and the ride right now. Lines that rarely change the advice for a given question are
 * left out, to keep the message short (and the answer fast): races for a rival question, training for a bridge.
 */
export function buildContext(r: CoachRequest): string[] {
  const mode: Mode = r.mode ?? "race";
  const { rider, live } = r;
  const broad = r.kind === "status" || r.kind === "free" || r.kind === "zone" || r.kind === "hold";
  const lines: string[] = [mode === "ride" ? "Session: a ride, no finish line." : "Session: a race."];
  // The road ahead is described on its own: small models added the rider's current power and heart rate to it.
  if (r.kind === "ahead") return lines;
  if (rider) {
    const wkg = rider.weightKg ? ` (${(rider.cpW / rider.weightKg).toFixed(1)} W/kg)` : "";
    const bests = [
      rider.best5sW !== undefined && `5 s ${rider.best5sW} W`,
      rider.best1minW !== undefined && `1 min ${rider.best1minW} W`,
      rider.best5minW !== undefined && `5 min ${rider.best5minW} W`,
      rider.best20minW !== undefined && `20 min ${rider.best20minW} W`,
    ].filter(Boolean);
    lines.push(`Rider: critical power ${rider.cpW} W${wkg}, reserve ${rider.wPrimeKJ} kJ${bests.length ? `; best efforts ${bests.join(", ")}` : ""}.`);
    if (rider.profileRides < 5 || (rider.newestRideDays ?? 0) > 60) {
      lines.push(`Note: the profile rests on ${rider.profileRides} rides${rider.newestRideDays !== undefined ? `, the newest ${rider.newestRideDays} days old` : ""}: it may be off.`);
    }
    const training = [
      rider.form && rider.form !== "normal" && `freshness ${FORM_TEXT[rider.form]}`,
      rider.daysSinceHard !== undefined && rider.daysSinceHard <= 2 && `last hard ride ${rider.daysSinceHard === 0 ? "today" : `${rider.daysSinceHard} day${rider.daysSinceHard > 1 ? "s" : ""} ago`}`,
    ].filter(Boolean);
    if (broad) {
      lines.push(
        `Training: last 7 days ${rider.weekRides} rides, ${rider.weekHours} h, ${rider.weekKm} km; last 28 days ${rider.monthHours} h` +
          `${rider.daysSinceHard !== undefined ? `; last hard ride ${rider.daysSinceHard} days ago` : ""}${rider.form ? `; freshness ${FORM_TEXT[rider.form]}` : ""}.`,
      );
    } else if (training.length > 0 && r.kind !== "rival" && r.kind !== "peloton") {
      lines.push(`Training: ${training.join("; ")}.`);
    }
    if (rider.races && (broad || r.kind === "attack") && mode === "race") {
      lines.push(
        `Races ridden with the coach: ${rider.races}, typically ${rider.raceMin ?? "?"} min` +
          `${rider.raceKm !== undefined ? ` and ${rider.raceKm} km` : ""}; reserve emptied in ${rider.racesEmptied ?? 0}, blew up in ${rider.racesBlewUp ?? 0}.`,
      );
    }
  }
  if (live) {
    const now: string[] = [];
    if (live.powerW !== undefined) now.push(`${live.powerW} W now`);
    // The rider is told the age in so many words by the code (see `note` in answer.ts).
    if (live.powerAgeS !== undefined) now.push(`power and reserve read ${live.powerAgeS} s ago`);
    if (live.avg30sW !== undefined) now.push(`30 s ${live.avg30sW} W`);
    if (live.avg3minW !== undefined) now.push(`3 min ${live.avg3minW} W`);
    const effort = effortPower(live);
    if (rider && effort !== undefined) {
      const zone = zoneOf(effort, rider.cpW);
      now.push(`zone ${zone} ${zoneName(zone)}, ${pct(effort, rider.cpW)}% of critical power`);
    }
    const trend =
      live.balanceTrend === undefined || Math.abs(live.balanceTrend) < 1
        ? ""
        : `, ${live.balanceTrend < 0 ? "falling" : "refilling"} ${Math.abs(live.balanceTrend)} point${Math.abs(live.balanceTrend) === 1 ? "" : "s"} a minute`;
    now.push(`reserve ${live.balancePercent}%${trend}`);
    lines.push(`Now: ${now.join("; ")}.`);
    if (live.hr !== undefined && heartRateMatters(r)) {
      const hr = [`${live.hr} bpm`];
      if (rider?.hrAtCp) hr.push(`${pct(live.hr, rider.hrAtCp)}% of the ${rider.hrAtCp} bpm usual at critical power`);
      if (rider?.maxHrSeen) hr.push(`highest ever seen ${rider.maxHrSeen} bpm`);
      if (live.hrDriftPct !== undefined) hr.push(`drift ${live.hrDriftPct >= 0 ? "+" : ""}${live.hrDriftPct}% since minutes 5 to 10`);
      lines.push(`Heart rate: ${hr.join("; ")}.`);
    }
    const ride = [
      live.cadenceRpm !== undefined && `cadence ${live.cadenceRpm} rpm`,
      live.speedKmh !== undefined && `speed ${live.speedKmh} km/h`,
      live.gradePct !== undefined && `gradient ${live.gradePct}% over the last 200 m`,
      live.elapsedS !== undefined && `${fmtDuration(live.elapsedS)} ridden`,
      live.doneKm !== undefined && `${live.doneKm} km done`,
      mode === "race" && live.remainingKm !== undefined && `${live.remainingKm} km to go`,
      mode === "race" && live.remainingS !== undefined && `${timeLeft(live.remainingS, live.finishBasis)} to go`,
    ].filter(Boolean);
    if (ride.length > 0) lines.push(`Ride: ${ride.join(", ")}.`);
    if (live.climbInKm !== undefined && live.climbKm !== undefined && live.climbPct !== undefined) {
      const where = live.climbInKm === 0 ? "on it now" : `in ${live.climbInKm} km`;
      lines.push(`Next climb${mode === "race" ? " before the finish" : ""}: ${where}, ${live.climbKm} km at ${live.climbPct}%.`);
    }
    if (live.lost?.length) {
      const names = { power: "power", hr: "heart rate", cadence: "cadence" } as const;
      lines.push(`Lost signals (unknown, do not guess): ${live.lost.map((s) => names[s]).join(", ")}.`);
    }
  }
  const power = questionPower(r);
  const comparison = rider && power !== undefined ? compareWithBests(power, rider) : undefined;
  if (comparison) lines.push(`Comparison: ${comparison}.`);
  const list = cautions(live, rider);
  const stop = stopCaution(list, mode);
  if (stop) lines.push(`CAUTION: ${CAUTION_TEXT[stop]}. The rider must ease off.`);
  for (const c of list.filter((c) => c !== stop)) lines.push(`Note: ${CAUTION_TEXT[c]}.`);
  return lines;
}

function questionMessage(r: CoachRequest): string {
  switch (r.kind) {
    case "attack":
      return buildUserMessage(r.facts);
    case "status":
      return buildStatusMessage(r.facts);
    case "bridge":
      return buildBridgeMessage(r.facts);
    case "peloton":
      return buildPelotonMessage(r.facts);
    case "rival":
      return buildRivalMessage(r.facts);
    case "hold":
      return buildHoldMessage(r.facts, r.live?.balancePercent);
    case "zone":
      return buildZoneMessage(r.facts);
    case "free":
      return buildFreeMessage(r.facts);
    case "ahead":
      return buildAheadMessage(r.facts);
  }
}

/** Message sent to the model: the question's facts, then what is known about the rider and the ride. */
export function buildMessage(r: CoachRequest): string {
  const question = questionMessage(r);
  if (!r.rider && !r.live && !r.mode) return question;
  return [question, "", "Context:", ...buildContext(r)].join("\n");
}
