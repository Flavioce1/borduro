/**
 * Comprend une question tapee (ou transcrite), avec des regles simples et testables.
 * Le modele de langage n'intervient pas ici : c'est le code qui decide de quoi on parle.
 */

export type Intent = "attack" | "status" | "unknown";

export interface ParsedQuestion {
  intent: Intent;
  /** Puissance visee explicite : "a 350 W". */
  targetPower?: number;
  /** Ecart vise : "+80 W", "80 W de plus". */
  deltaPower?: number;
  /** Distance restante annoncee : "il reste 5 km", "4,5 km". */
  remainingKm?: number;
}

const ATTACK = /(attaqu|sprint|accel|accél|relanc|saut|part(ir|e)\b|tenir|tiens|peux|puis-je|je pousse|monter)/i;
const STATUS = /(comment|r[ée]serve|[ée]tat|forme|jauge|batterie|o[uù] j'en suis|ca va|ça va)/i;

export function parseQuestion(text: string): ParsedQuestion {
  const q = text.trim();
  const out: ParsedQuestion = { intent: "unknown" };

  const km = q.match(/(\d+(?:[.,]\d+)?)\s*km\b/i);
  if (km?.[1]) out.remainingKm = Number(km[1].replace(",", "."));

  const delta = q.match(/\+\s*(\d{1,4})\s*w\b/i) ?? q.match(/(\d{1,4})\s*w(?:atts?)?\s+de\s+plus/i);
  const target = q.match(/(\d{2,4})\s*w(?:atts?)?\b/i);
  if (delta?.[1]) out.deltaPower = Number(delta[1]);
  else if (target?.[1]) out.targetPower = Number(target[1]);

  if (out.targetPower !== undefined || out.deltaPower !== undefined || ATTACK.test(q)) out.intent = "attack";
  else if (STATUS.test(q)) out.intent = "status";
  return out;
}
