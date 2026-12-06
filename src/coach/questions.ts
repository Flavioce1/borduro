/**
 * Understands a typed (or transcribed) question with simple, testable rules.
 * The language model plays no part here: the code decides what the question is about.
 * English and French are both understood whatever the language setting: a rider may mix them.
 */

export type Intent = "attack" | "status" | "bridge" | "rival" | "peloton" | "unknown";

export interface ParsedQuestion {
  intent: Intent;
  /** Explicit target power: "at 350 W", "à 350 W". */
  targetPower?: number;
  /** Power increase: "+80 W", "80 W more", "80 W de plus". */
  deltaPower?: number;
  /** Remaining distance stated in the question: "5 km to go", "4.5 km left", "il reste 4,5 km". */
  remainingKm?: number;
  /** Target effort duration: "for 2 min", "90 s", "2 min 30", "pendant 2 min". */
  durationS?: number;
}

// Checked in this order; the first match wins (English or French). Each pattern stays narrow so that
// common words ("can", "go", "left", "group") do not pull a question into the wrong intent.
const BRIDGE =
  /\b(?:bridge|stay\s+(?:here|put|in\s+(?:my|the)\s+group)|(?:jump|get|go)\s+across|(?:jump|get)\s+up\s+to|close\s+(?:it|that|the\s+gap)|catch(?:ing)?|chas(?:e|ing)|join\s+(?:them|the\s+(?:group|break))|(?:group|break(?:away)?|bunch)\s+(?:ahead|in\s+front|up\s+the\s+road)|front\s+group)\b/i;
const PELOTON =
  /\b(?:others|other\s+riders|riders?\s+around|around\s+me|everyone|everybody|bunch|pack|peloton|who(?:'s|\s+is)\s+(?:the\s+)?strongest|who(?:'s|\s+is)\s+(?:cracking|suffering|struggling|hurting|fading|tired|in\s+the\s+red|on\s+the\s+limit)|how(?:'s|\s+is)\s+(?:my|the)\s+group|group'?s\s+form)\b/i;
const RIVAL =
  /\b(?:(?:rider|guy|one|wheel)\s+(?:ahead|in\s+front)|rival|opponent|who(?:'s|\s+is)\s+(?:ahead|in\s+front)|how\s+(?:strong|good|fast|fit|fresh)\s+is|is\s+(?:he|she|they)\s+(?:strong|stronger|weaker|fresh|tired|fading)|stronger\s+than\s+me|(?:his|her|their)\s+form|form\s+of)\b/i;
const ATTACK =
  /\b(?:attack\w*|sprint\w*|accelerat\w*|kick\w*|surg(?:e|ing)|launch\w*|jump\w*|push\w*|hold\w*|keep\s+(?:it|this|that)\s+up|go\s+(?:now|for\s+it|hard|harder|long|solo|early|all\s+in)|time\s+to\s+go|(?:can|could|should|shall)\s+i\s+(?:still\s+|now\s+|really\s+|just\s+)?(?:go|keep|make\s+it|last|ride|try|up|lift|raise|increase|dig|step))\b/i;
const STATUS =
  /\b(?:how\s+am\s+i|how\s+i'?m|how\s+i\s+am|status|reserve|battery|tank|gauge|energy|fuel|legs|matches|w'?\s*bal(?:ance)?|w\s*prime|my\s+form|how\s+much\s+(?:is\s+|do\s+i\s+have\s+|have\s+i\s+got\s+)?left)\b/i;

// French rules. Accented letters are not word characters for \b, so a word start is "no letter before".
const BRIDGE_FR =
  /(?<!\p{L})(?:reste\s+ici|je\s+saute|sauter\s+(?:dans|sur|vers)|rejoind|combl|bouch|faire\s+le\s+pont|pont(?!\p{L})|groupe\s+devant)/iu;
const PELOTON_FR =
  /(?<!\p{L})(?:les\s+autres|autour\s+de\s+moi|coureurs?\s+autour|peloton|qui\s+est\s+le\s+plus\s+fort|qui\s+craque|forme\s+des\s+autres|forme\s+du\s+groupe)/iu;
const RIVAL_FR =
  /(?<!\p{L})(?:celui\s+devant|coureur\s+devant|rival|adversaire|qui\s+est\s+devant|devant\s+est(?:-il)?\s+fort|niveau\s+devant|forme\s+de\s+)/iu;
const ATTACK_FR =
  /(?<!\p{L})(?:attaqu|sprint|acc[eé]l|relanc|saut|part(?:ir|e)(?!\p{L})|tenir|tiens|peux|puis-je|je\s+pousse|monter)/iu;
const STATUS_FR =
  /(?<!\p{L})(?:comment|r[eé]serve|[eé]tat(?!\p{L})|formes?(?!\p{L})|jauge|batterie|o[uù]\s+j['’]en\s+suis|[cç]a\s+va)/iu;

/** "4.5" or "4,5" (French decimal comma). */
const decimal = (text: string) => Number(text.replace(",", "."));

function parseDurationS(q: string): number | undefined {
  const clock = q.match(/\b(\d{1,2}):([0-5]\d)\b/);
  if (clock?.[1] && clock[2]) {
    const total = Number(clock[1]) * 60 + Number(clock[2]);
    if (total > 0) return total;
  }
  const minSec = q.match(
    /(\d{1,3})\s*(?:min(?:ute)?s?|mn|m)\s*(?:(?:and|et)\s+)?(\d{1,2})(?!\d|\s*(?:km|kilom|k\b|w\b|watts?))(?:\s*(?:sec(?:onde?)?s?|s))?\b/i,
  );
  if (minSec?.[1] && minSec[2]) {
    const total = Number(minSec[1]) * 60 + Number(minSec[2]);
    if (total > 0) return total;
  }
  const mins = q.match(/(\d+(?:[.,]\d+)?)\s*(?:min(?:ute)?s?|mn)\b/i);
  if (mins?.[1]) {
    const total = Math.round(decimal(mins[1]) * 60);
    if (total > 0) return total;
  }
  const secs = q.match(/(\d{1,4})\s*(?:sec(?:onde?)?s?|s)\b/i);
  if (secs?.[1]) {
    const total = Number(secs[1]);
    if (total > 0) return total;
  }
  return undefined;
}

export function parseQuestion(text: string): ParsedQuestion {
  // Speech recognition and phone keyboards often produce curly apostrophes.
  const q = text.trim().replace(/[‘’]/g, "'");
  const out: ParsedQuestion = { intent: "unknown" };

  const km =
    q.match(/(\d+(?:[.,]\d+)?)\s*(?:km|kilom[eè]t(?:er|re)s?)\b/i) ??
    q.match(/(\d+(?:[.,]\d+)?)\s*k\s+(?:to\s+go|left|remaining)\b/i);
  if (km?.[1]) out.remainingKm = decimal(km[1]);

  const durationS = parseDurationS(q);
  if (durationS !== undefined) out.durationS = durationS;

  const delta =
    q.match(/\+\s*(\d{1,4})\s*w(?:atts?)?\b/i) ??
    q.match(/(\d{1,4})\s*w(?:atts?)?\s+(?:more|extra|harder|higher|de\s+plus|en\s+plus)\b/i) ??
    q.match(/\b(?:another|an\s+extra|extra)\s+(\d{1,4})\s*w(?:atts?)?\b/i);
  const target = q.match(/(\d{2,4})\s*w(?:atts?)?\b/i);
  if (delta?.[1]) out.deltaPower = Number(delta[1]);
  else if (target?.[1]) out.targetPower = Number(target[1]);

  if (out.targetPower !== undefined || out.deltaPower !== undefined) out.intent = "attack";
  else if (BRIDGE.test(q) || BRIDGE_FR.test(q)) out.intent = "bridge";
  else if (PELOTON.test(q) || PELOTON_FR.test(q)) out.intent = "peloton";
  else if (RIVAL.test(q) || RIVAL_FR.test(q)) out.intent = "rival";
  else if (ATTACK.test(q) || ATTACK_FR.test(q)) out.intent = "attack";
  else if (STATUS.test(q) || STATUS_FR.test(q)) out.intent = "status";
  return out;
}
