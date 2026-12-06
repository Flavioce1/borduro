/**
 * Comprend une question tapee (ou transcrite), avec des regles simples et testables.
 * Le modele de langage n'intervient pas ici : c'est le code qui decide de quoi on parle.
 */

export type Intent = "attack" | "status" | "bridge" | "rival" | "peloton" | "unknown";

export interface ParsedQuestion {
  intent: Intent;
  /** Puissance visee explicite : "a 350 W". */
  targetPower?: number;
  /** Ecart vise : "+80 W", "80 W de plus". */
  deltaPower?: number;
  /** Distance restante annoncee : "il reste 5 km", "4,5 km". */
  remainingKm?: number;
  /** Duree d'effort visee : "pendant 2 min", "sur 90 s", "2 min 30". */
  durationS?: number;
}

const BRIDGE = /(reste\s+ici|je\s+saute|sauter\s+(?:dans|sur|vers)|rejoind|combl|bouch|faire\s+le\s+pont|pont\b|groupe\s+devant)/i;
const PELOTON = /(les\s+autres|autour\s+de\s+moi|coureurs?\s+autour|peloton|qui\s+est\s+le\s+plus\s+fort|qui\s+craque|forme\s+des\s+autres|forme\s+du\s+groupe)/i;
const RIVAL = /(celui\s+devant|coureur\s+devant|rival|adversaire|qui\s+est\s+devant|devant\s+est(?:-il)?\s+fort|niveau\s+devant|forme\s+de\s+)/i;
const ATTACK = /(attaqu|sprint|accel|accél|relanc|saut|part(ir|e)\b|tenir|tiens|peux|puis-je|je pousse|monter)/i;
const STATUS = /(comment|r[ée]serve|[ée]tat|forme|jauge|batterie|o[uù] j'en suis|ca va|ça va)/i;

function parseDurationS(q: string): number | undefined {
  const minSec = q.match(/(\d{1,3})\s*(?:min(?:utes?)?|mn|m)\s*(\d{1,2})(?:\s*(?:sec(?:ondes?)?|s))?\b/i);
  if (minSec?.[1] && minSec[2]) {
    const total = Number(minSec[1]) * 60 + Number(minSec[2]);
    if (total > 0) return total;
  }
  const mins = q.match(/(\d+(?:[.,]\d+)?)\s*(?:min(?:utes?)?|mn)\b/i);
  if (mins?.[1]) {
    const total = Math.round(Number(mins[1].replace(",", ".")) * 60);
    if (total > 0) return total;
  }
  const secs = q.match(/(\d{1,4})\s*(?:sec(?:ondes?)?|s)\b/i);
  if (secs?.[1]) {
    const total = Number(secs[1]);
    if (total > 0) return total;
  }
  return undefined;
}

export function parseQuestion(text: string): ParsedQuestion {
  const q = text.trim();
  const out: ParsedQuestion = { intent: "unknown" };

  const km = q.match(/(\d+(?:[.,]\d+)?)\s*km\b/i);
  if (km?.[1]) out.remainingKm = Number(km[1].replace(",", "."));

  const durationS = parseDurationS(q);
  if (durationS !== undefined) out.durationS = durationS;

  const delta = q.match(/\+\s*(\d{1,4})\s*w\b/i) ?? q.match(/(\d{1,4})\s*w(?:atts?)?\s+de\s+plus/i);
  const target = q.match(/(\d{2,4})\s*w(?:atts?)?\b/i);
  if (delta?.[1]) out.deltaPower = Number(delta[1]);
  else if (target?.[1]) out.targetPower = Number(target[1]);

  if (out.targetPower !== undefined || out.deltaPower !== undefined) out.intent = "attack";
  else if (BRIDGE.test(q)) out.intent = "bridge";
  else if (PELOTON.test(q)) out.intent = "peloton";
  else if (RIVAL.test(q)) out.intent = "rival";
  else if (ATTACK.test(q)) out.intent = "attack";
  else if (STATUS.test(q)) out.intent = "status";
  return out;
}
