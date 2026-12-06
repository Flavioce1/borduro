import type { BridgeFacts } from "../rivals/assessBridge";
import type { PelotonFormFacts } from "../rivals/assessPelotonForm";
import type { RivalFacts } from "../rivals/assessRival";
import type { CoachFacts } from "./decide";
import type { Language } from "./language";
import type { CoachRequest } from "./request";
import type { StatusFacts } from "./status";

const ANSWER_LANGUAGE: Record<Language, string> = {
  en: "You answer in English, the way a coach talks to a rider on the team radio, with contractions and plain words.",
  fr: [
    "You answer in French, the way a French directeur sportif talks to a rider on the team radio:",
    "say \"tu\", use everyday spoken French and the words French cyclists use (réserve, relance, boucher le trou,",
    "rester dans les roues, en garder sous la pédale, cramer), and no English words.",
  ].join(" "),
};

/** One example per language, only to set the tone: different facts, never to be copied. */
const TONE_EXAMPLE: Record<Language, string> = {
  en: "Example of the tone, for other facts: \"Not yet. You've got half your reserve and twenty minutes to go, so sit in and keep it under 240 watts.\"",
  fr: "Example of the tone, for other facts: \"Pas encore. Il te reste la moitié de ta réserve et vingt minutes de course, alors reste dans les roues et ne dépasse pas 240 watts.\"",
};

/**
 * Instructions for the model. The facts stay in English whatever the language:
 * only the answer is written in the rider's language. The answer is read aloud by a speech voice,
 * so it is written for the ear: short sentences, plain words, units in full, few numbers.
 */
export function systemPrompt(language: Language = "en"): string {
  return [
    `You are the rider's coach, speaking in their earpiece during a bike race. ${ANSWER_LANGUAGE[language]}`,
    "Sound like a calm, confident person, not a report: give the decision first, then the one reason that matters, then what to do.",
    "One to three short sentences, 35 words at most.",
    "Your words are read aloud: write units in full (watts, minutes, seconds, percent, kilometers), no symbols, abbreviations or brackets.",
    "Use two numbers at most. Say durations the way people do (about seven minutes, a minute and a half, just over an hour) and never give seconds beyond two minutes; quote powers, percentages and distances exactly.",
    "You receive FACTS that are already computed. You do not recompute anything and you never invent a number: every number you say comes from the facts (rounding a duration is fine).",
    "Never say verdict, partial, CP or W prime; call W prime the reserve.",
    "Do not repeat the question, do not greet, do not hedge, and do not start every answer the same way.",
    "No lists, no markdown, no emoji.",
    TONE_EXAMPLE[language],
  ].join(" ");
}

export const SYSTEM_PROMPT = systemPrompt("en");

const fmtDuration = (s: number) => {
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return m > 0 ? `${m} min ${r} s` : `${r} s`;
};

/** User message sent to the model: the facts in plain text, nothing else. */
export function buildUserMessage(f: CoachFacts): string {
  const question =
    f.targetDurationS !== undefined
      ? `Question: can I attack at ${f.targetPower} W for ${fmtDuration(f.targetDurationS)}?`
      : `Question: can I attack at ${f.targetPower} W?`;
  const lines = [
    question,
    `Computed verdict: ${f.verdict} (go = sustainable, partial = sustainable for a limited time, no = not sustainable)`,
    `Recommended attack duration: ${f.verdict === "no" ? "none" : fmtDuration(f.attackSeconds)}`,
    `Estimated time remaining: ${fmtDuration(f.remainingS)}`,
    `Energy reserve: ${Math.round(f.balancePercent)}%`,
    `Maximum power sustainable to the finish: ${f.maxPowerToFinish} W`,
  ];
  if (f.hr !== undefined) lines.push(`Heart rate: ${Math.round(f.hr)} bpm`);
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
    `Computed verdict: ${f.verdict} (bridge = you can bridge, wait = wait or hold back, stay = stay in your group)`,
    `Gap to the group ahead: ${f.gapS} s (${f.groupSize} rider${f.groupSize > 1 ? "s" : ""})`,
    `Estimated bridging effort: ${f.bridgePowerW} W for ${fmtDuration(f.bridgeSeconds)}`,
    `Current reserve: ${Math.round(f.balancePercent)}%; after bridging: ${Math.round(f.afterBridgeBalancePercent)}%`,
  ];
  if (f.groupAheadPowerW !== undefined) lines.push(`Average power of the group ahead: ${f.groupAheadPowerW} W`);
  if (f.remainingS !== undefined) lines.push(`Estimated time remaining: ${fmtDuration(f.remainingS)}`);
  if (f.hr !== undefined) lines.push(`Heart rate: ${Math.round(f.hr)} bpm`);
  if (f.profileLikelyLow) lines.push("Note: the reserve is negative, so the profile probably underestimates the rider.");
  return lines.join("\n");
}

/** Message for "how strong is the rider ahead?" or a selected rider. */
export function buildRivalMessage(f: RivalFacts): string {
  const lines = [
    `Question: how strong is this rival (${f.riderLabel}) and what shape are they in?`,
    `Computed assessment: ${f.level} (stronger = stronger than you, similar = close to your level, weaker = weaker than you, unknown = limited data)`,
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
    `Riders showing signs of fatigue (heart rate > 175 bpm or > 108% FTP): ${f.fatiguedCount}`,
    `Your W' reserve: ${f.balancePercent}%; your CP: ${f.myCpW} W${f.myCpWkg !== undefined ? ` (${f.myCpWkg} W/kg)` : ""}`,
  ];
  if (f.avgGroupPowerW !== undefined) {
    lines.push(`Average power of the group: ${f.avgGroupPowerW} W${f.avgGroupWkg !== undefined ? ` (${f.avgGroupWkg} W/kg)` : ""}`);
  }
  if (f.strongestPowerW !== undefined || f.strongestWkg !== undefined) {
    lines.push(
      `Most dangerous rider: gap ${f.strongestGapS ?? 0} s, ${f.strongestPowerW ?? "?"} W${
        f.strongestWkg !== undefined ? ` (${f.strongestWkg} W/kg)` : ""
      }${f.strongestCategory ? `, cat. ${f.strongestCategory}` : ""}${
        f.strongestEffortPct !== undefined ? `, at ${f.strongestEffortPct}% FTP` : ""
      }`,
    );
  }
  return lines.join("\n");
}

/** Message sent to the model, depending on the question type. */
export function buildMessage(r: CoachRequest): string {
  if (r.kind === "attack") return buildUserMessage(r.facts);
  if (r.kind === "status") return buildStatusMessage(r.facts);
  if (r.kind === "bridge") return buildBridgeMessage(r.facts);
  if (r.kind === "peloton") return buildPelotonMessage(r.facts);
  return buildRivalMessage(r.facts);
}
