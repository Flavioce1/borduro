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
  const lines = [
    `Question : puis-je attaquer a ${f.targetPower} W ?`,
    `Verdict calcule : ${f.verdict} (go = tenable jusqu'a l'arrivee, partial = tenable un temps limite, no = non)`,
    `Duree d'attaque conseillee : ${f.verdict === "no" ? "aucune" : fmtDuration(f.attackSeconds)}`,
    `Temps restant estime : ${fmtDuration(f.remainingS)}`,
    `Reserve d'energie : ${Math.round(f.balancePercent)} %`,
    `Puissance maximale tenable jusqu'a l'arrivee : ${f.maxPowerToFinish} W`,
  ];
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
  if (f.remainingS !== undefined) lines.push(`Temps restant estime : ${fmtDuration(f.remainingS)}`);
  if (f.maxPowerToFinish !== undefined) {
    lines.push(`Puissance maximale tenable jusqu'a l'arrivee : ${f.maxPowerToFinish} W`);
  }
  if (f.profileLikelyLow) lines.push("Note : reserve negative, le profil sous-estime probablement l'athlete.");
  return lines.join("\n");
}

/** Message envoye au modele, selon le type de question. */
export function buildMessage(r: CoachRequest): string {
  return r.kind === "attack" ? buildUserMessage(r.facts) : buildStatusMessage(r.facts);
}
