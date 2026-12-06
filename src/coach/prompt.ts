import type { BridgeFacts } from "../rivals/assessBridge";
import type { PelotonFormFacts } from "../rivals/assessPelotonForm";
import type { RivalFacts } from "../rivals/assessRival";
import type { CoachFacts } from "./decide";
import type { CoachRequest } from "./request";
import type { StatusFacts } from "./status";

export const SYSTEM_PROMPT = [
  "Tu es un coach de course cycliste. Tu reponds en francais, en une ou deux phrases courtes, a voix haute.",
  "Tu recois des FAITS deja calcules. Tu ne recalcules rien et tu n'inventes aucun chiffre.",
  "Tu cites uniquement les chiffres presents dans les faits.",
  "Pas de liste, pas de markdown, pas d'emoji.",
].join(" ");

const fmtDuration = (s: number) => {
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return m > 0 ? `${m} min ${r} s` : `${r} s`;
};

/** Message utilisateur envoye au modele : les faits en clair, rien d'autre. */
export function buildUserMessage(f: CoachFacts): string {
  const question =
    f.targetDurationS !== undefined
      ? `Question : puis-je attaquer a ${f.targetPower} W pendant ${fmtDuration(f.targetDurationS)} ?`
      : `Question : puis-je attaquer a ${f.targetPower} W ?`;
  const lines = [
    question,
    `Verdict calcule : ${f.verdict} (go = tenable, partial = tenable un temps limite, no = non)`,
    `Duree d'attaque conseillee : ${f.verdict === "no" ? "aucune" : fmtDuration(f.attackSeconds)}`,
    `Temps restant estime : ${fmtDuration(f.remainingS)}`,
    `Reserve d'energie : ${Math.round(f.balancePercent)} %`,
    `Puissance maximale tenable jusqu'a l'arrivee : ${f.maxPowerToFinish} W`,
  ];
  if (f.hr !== undefined) lines.push(`Frequence cardiaque : ${Math.round(f.hr)} bpm`);
  if (f.profileLikelyLow) lines.push("Note : reserve negative, le profil sous-estime probablement l'athlete.");
  return lines.join("\n");
}

/** Message pour "comment je suis ?". */
export function buildStatusMessage(f: StatusFacts): string {
  const lines = [
    "Question : comment je suis ?",
    `Reserve d'energie : ${Math.round(f.balancePercent)} %`,
    `Puissance critique (tenable longtemps) : ${f.cp} W`,
  ];
  if (f.avg30s !== undefined) lines.push(`Puissance moyenne 30 s : ${f.avg30s} W`);
  if (f.avg5min !== undefined) lines.push(`Puissance moyenne 5 min : ${f.avg5min} W`);
  if (f.hr !== undefined) lines.push(`Frequence cardiaque : ${Math.round(f.hr)} bpm`);
  if (f.recentWeekKm !== undefined) lines.push(`Volume des 7 derniers jours (Strava) : ${f.recentWeekKm} km`);
  if (f.remainingS !== undefined) lines.push(`Temps restant estime : ${fmtDuration(f.remainingS)}`);
  if (f.maxPowerToFinish !== undefined) {
    lines.push(`Puissance maximale tenable jusqu'a l'arrivee : ${f.maxPowerToFinish} W`);
  }
  if (f.profileLikelyLow) lines.push("Note : reserve negative, le profil sous-estime probablement l'athlete.");
  return lines.join("\n");
}

/** Message pour "je reste ici ou je saute ?". */
export function buildBridgeMessage(f: BridgeFacts): string {
  const lines = [
    "Question : je reste dans mon groupe ou je saute vers le groupe devant ?",
    `Verdict calcule : ${f.verdict} (bridge = tu peux sauter, wait = attends ou temporise, stay = reste dans ton groupe)`,
    `Ecart avec le groupe devant : ${f.gapS} s (${f.groupSize} coureur${f.groupSize > 1 ? "s" : ""})`,
    `Effort de pont estime : ${f.bridgePowerW} W pendant ${fmtDuration(f.bridgeSeconds)}`,
    `Reserve actuelle : ${Math.round(f.balancePercent)} % ; apres le pont : ${Math.round(f.afterBridgeBalancePercent)} %`,
  ];
  if (f.groupAheadPowerW !== undefined) lines.push(`Allure moyenne du groupe devant : ${f.groupAheadPowerW} W`);
  if (f.remainingS !== undefined) lines.push(`Temps restant estime : ${fmtDuration(f.remainingS)}`);
  if (f.hr !== undefined) lines.push(`Frequence cardiaque : ${Math.round(f.hr)} bpm`);
  if (f.profileLikelyLow) lines.push("Note : reserve negative, le profil sous-estime probablement l'athlete.");
  return lines.join("\n");
}

/** Message pour "celui devant est-il fort ?" ou un coureur cible. */
export function buildRivalMessage(f: RivalFacts): string {
  const lines = [
    `Question : quel est le niveau et l'etat de forme de ce rival (${f.riderLabel}) ?`,
    `Evaluation calculee : ${f.level} (stronger = plus fort, similar = niveau proche, weaker = moins fort, unknown = donnees limitees)`,
    `Ecart : ${f.gapS >= 0 ? `+${f.gapS}` : f.gapS} s`,
    `Ta puissance critique : ${f.myCpW} W${f.myCpWkg !== undefined ? ` (${f.myCpWkg} W/kg)` : ""}`,
  ];
  if (f.livePowerW !== undefined) lines.push(`Watts actuels du rival : ${f.livePowerW} W`);
  if (f.liveWkg !== undefined) lines.push(`W/kg actuels du rival : ${f.liveWkg} W/kg`);
  if (f.liveHr !== undefined) lines.push(`Cardio actuel du rival : ${f.liveHr} bpm`);
  if (f.effortPctFtp !== undefined) lines.push(`Effort estime : ${f.effortPctFtp} % de sa FTP`);
  if (f.category) lines.push(`Categorie publique : ${f.category}`);
  if (f.racingScore !== undefined) lines.push(`Racing Score : ${f.racingScore}`);
  if (f.ftpWkg !== undefined) lines.push(`FTP public estime : ${f.ftpWkg} W/kg`);
  if (f.peak5mW !== undefined) lines.push(`Pic 5 min sur la sortie : ${f.peak5mW} W`);
  return lines.join("\n");
}

/** Message pour "quel est l'etat de forme des autres autour ?". */
export function buildPelotonMessage(f: PelotonFormFacts): string {
  const lines = [
    "Question : quel est l'etat de forme des autres coureurs autour de moi ?",
    `Coureurs proches : ${f.nearbyCount} (${f.aheadCount} devant, ${f.inGroupCount} dans ton groupe, ${f.behindCount} derriere)`,
    `Coureurs montrant des signes de fatigue (cardio > 175 bpm ou > 108 % FTP) : ${f.fatiguedCount}`,
    `Ta reserve W' : ${f.balancePercent} % ; ta CP : ${f.myCpW} W${f.myCpWkg !== undefined ? ` (${f.myCpWkg} W/kg)` : ""}`,
  ];
  if (f.avgGroupPowerW !== undefined) {
    lines.push(`Allure moyenne du groupe : ${f.avgGroupPowerW} W${f.avgGroupWkg !== undefined ? ` (${f.avgGroupWkg} W/kg)` : ""}`);
  }
  if (f.strongestPowerW !== undefined || f.strongestWkg !== undefined) {
    lines.push(
      `Coureur le plus dangereux : ecart ${f.strongestGapS ?? 0} s, ${f.strongestPowerW ?? "?"} W${
        f.strongestWkg !== undefined ? ` (${f.strongestWkg} W/kg)` : ""
      }${f.strongestCategory ? `, cat. ${f.strongestCategory}` : ""}${
        f.strongestEffortPct !== undefined ? `, a ${f.strongestEffortPct} % FTP` : ""
      }`,
    );
  }
  return lines.join("\n");
}

/** Message envoye au modele, selon le type de question. */
export function buildMessage(r: CoachRequest): string {
  if (r.kind === "attack") return buildUserMessage(r.facts);
  if (r.kind === "status") return buildStatusMessage(r.facts);
  if (r.kind === "bridge") return buildBridgeMessage(r.facts);
  if (r.kind === "peloton") return buildPelotonMessage(r.facts);
  return buildRivalMessage(r.facts);
}
