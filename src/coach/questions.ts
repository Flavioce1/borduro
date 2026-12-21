/**
 * Understands a typed (or transcribed) question with simple, testable rules.
 * The language model plays no part here: the code decides what the question is about.
 * English and French are both understood whatever the language setting: a rider may mix them.
 */

export type Intent = "attack" | "status" | "bridge" | "rival" | "peloton" | "hold" | "zone" | "ahead" | "unknown";

export interface ParsedQuestion {
  intent: Intent;
  /** Explicit target power: "at 350 W", "à 350 W". */
  targetPower?: number;
  /** Change of power: "+80 W", "plus 80 watts", "80 W de plus"; negative for "80 W less", "baisser de 80 W". */
  deltaPower?: number;
  /** Distance to the finish, only when the question says so: "5 km to go", "4.5 km left", "il reste 4,5 km". */
  remainingKm?: number;
  /** Target effort duration: "for 2 min", "90 s", "2 min 30", "pendant 2 min". */
  durationS?: number;
  /** Zone named in the question: "zone 2", "endurance", "seuil" (1 to 6, see src/coach/live.ts). */
  zone?: number;
  /** A hold question about power rather than time: "how hard can I keep going?", "quelle puissance je peux tenir ?". */
  horizon?: boolean;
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
// "How long can I hold this?", "how hard can I keep going?": a ride's questions, with or without a finish line.
const HOLD =
  /\b(?:how\s+long\s+(?:can|could)\s+i\s+(?:hold|keep|sustain|last|ride|stay|go\s+on)|how\s+(?:hard|much\s+harder|much)\s+can\s+i\s+(?:keep|go|ride|push|sustain|hold)|how\s+much\s+longer|what\s+(?:power|pace|watts?)\s+can\s+i\s+(?:hold|keep|sustain|ride))\b/i;
const HORIZON = /\b(?:how\s+(?:hard|much(?!\s+longer))|what\s+(?:power|pace|watts?))\b/i;
const ZONE =
  /\b(?:zones?|right\s+(?:pace|intensity|effort)|too\s+(?:hard|easy|fast|slow)|(?:endurance|tempo|threshold|recovery|sweet\s*spot)\s+(?:pace|effort|ride|zone)|easy\s+enough)\b/i;
// "What's ahead?", "how long is the climb?": the road ahead. Narrow on purpose: "the group ahead" is a bridge question.
const AHEAD =
  /\b(?:what(?:'s|\s+is)\s+(?:ahead|coming(?:\s+up)?|next|up\s+next)|what\s+comes\s+next|road\s+(?:like\s+)?ahead|(?:next|any|is\s+there\s+a)\s+(?:climbs?|hills?|descents?|downhills?)|how\s+(?:long|steep|hard|big)\s+is\s+(?:the|this|that|next)\s+(?:climb|hill|descent)|(?:rest\s+of\s+the|the)\s+course\s+(?:ahead|profile)|course\s+profile|profile\s+ahead)\b/i;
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
const HOLD_FR =
  /(?<!\p{L})(?:combien\s+de\s+temps\s+(?:je\s+)?(?:peux|vais|tiens|tenir)|je\s+tiens\s+combien|quelle\s+puissance\s+(?:je\s+)?(?:peux|tenir|tiens)|jusqu['’]o[uù]\s+je\s+(?:peux|tiens)|combien\s+(?:je\s+)?(?:peux|tiens)\s+(?:encore|tenir))/iu;
const HORIZON_FR = /(?<!\p{L})(?:quelle\s+puissance|jusqu['’]o[uù])/iu;
const ZONE_FR =
  /(?<!\p{L})(?:zones?(?!\p{L})|trop\s+(?:fort|vite|facile|doucement|dur)|bonne\s+intensit|bon\s+rythme|allure\s+(?:d['’])?endurance)/iu;
const AHEAD_FR =
  /(?<!\p{L})(?:qu['’]est-ce\s+qui\s+(?:arrive|vient|m['’]attend)|qu['’]y\s+a-t-il\s+devant|la\s+suite\s+du\s+parcours|prochaine?\s+(?:bosse|mont[eé]e|c[oô]te|descente|difficult[eé])|(?:il\s+y\s+a|y\s+a)(?:-t-il)?\s+(?:une|des)\s+(?:bosses?|mont[eé]es?|c[oô]tes?|descentes?)|profil\s+du\s+parcours|[cç]a\s+monte\s+encore|la\s+(?:bosse|mont[eé]e|c[oô]te)\s+(?:est|fait)\s+(?:longue|raide|combien))/iu;
const STATUS_FR =
  /(?<!\p{L})(?:comment|r[eé]serve|[eé]tat(?!\p{L})|formes?(?!\p{L})|jauge|batterie|o[uù]\s+j['’]en\s+suis|[cç]a\s+va)/iu;

/** "4.5" or "4,5" (French decimal comma). */
const decimal = (text: string) => Number(text.replace(",", "."));

/**
 * A distance only counts as the distance to the finish when the question says so. "The climb is 3 km long" or
 * "320 W for 1 km" also hold a number of km: read as the finish, they would turn a no into a yes.
 */
const KM = String.raw`(\d+(?:[.,]\d+)?)\s*(?:km|kilom[eè]t(?:er|re)s?)(?!\p{L})(?!\s*(?:\/\s*h|par\s+heure|per\s+hour|an\s+hour))`;
const A_FEATURE = String.raw`(?!\s+(?:de|of)\s+(?:mont[eé]e|bosse|c[oô]te|col|descente|plat|climb|climbing|descent|hill))`;
const REMAINING_KM: readonly RegExp[] = [
  new RegExp(String.raw`${KM}\s*(?:to\s+(?:go|ride|the\s+(?:finish|line|end))|left|remaining|out(?!\p{L})|(?:from|before|until|till)\s+(?:the\s+)?(?:finish|line|end))`, "iu"),
  new RegExp(String.raw`${KM}\s*(?:restants?|(?:avant|jusqu'[aà]|de|pour)\s+(?:l'|la\s+)(?:arriv[eé]e|ligne|fin))`, "iu"),
  new RegExp(String.raw`(?<!\p{L})(?:last|final|finish(?:\s+line)?\s+(?:is\s+)?in|remaining:?|derniers?|arriv[eé]e\s+(?:est\s+)?(?:dans|[aà]))\s+${KM}`, "iu"),
  new RegExp(String.raw`(?<!\p{L})(?:(?:il\s+)?(?:me\s+|nous\s+)?reste|encore|plus\s+que)\s+(?:encore\s+|plus\s+que\s+)?${KM}${A_FEATURE}`, "iu"),
  new RegExp(String.raw`(\d+(?:[.,]\d+)?)\s*derniers\s+(?:km|kilom[eè]tres)`, "iu"),
  /(\d+(?:[.,]\d+)?)\s*k\s+(?:to\s+go|left|remaining)\b/i,
];

function parseRemainingKm(q: string): number | undefined {
  for (const pattern of REMAINING_KM) {
    const km = q.match(pattern)?.[1];
    if (km) return decimal(km);
  }
  return undefined;
}

/**
 * A change of power, as opposed to a power to reach. Speech recognition writes "+80 W" as "plus 80 watts": read as a
 * target of 80 W, the answer would be a yes to a question the rider never asked. "Au plus 300 W" is a target.
 */
const WATTS = String.raw`(\d{1,4})\s*w(?:atts?)?(?!\p{L})`;
const MORE_POWER: readonly RegExp[] = [
  new RegExp(String.raw`\+\s*${WATTS}`, "iu"),
  new RegExp(String.raw`${WATTS}\s+(?:more|extra|harder|higher|de\s+plus|en\s+plus|above(?!\s+\p{L}*(?:cp|ftp|threshold)))(?!\p{L})`, "iu"),
  new RegExp(String.raw`(?<!\p{L})(?:another|an\s+extra|extra|(?<!\p{L}au\s|^au\s)plus|add(?:ing)?|up(?:\s+by)?|(?:increase|raise|go\s+up)(?:\s+\p{L}+)?\s+by|(?:r?ajout\p{L}*)|(?:mont|augment)\p{L}*\s+de)\s+${WATTS}`, "iu"),
];
const LESS_POWER: readonly RegExp[] = [
  new RegExp(String.raw`(?<![\d\p{L}]\s?)[-−]\s*${WATTS}`, "iu"),
  new RegExp(String.raw`${WATTS}\s+(?:less|fewer|lower|easier|de\s+moins|en\s+moins)(?!\p{L})`, "iu"),
  new RegExp(String.raw`(?<!\p{L})(?:minus|moins|down(?:\s+by)?|(?:drop|lower|reduce|cut|ease\s+off)(?:\s+\p{L}+)?\s+by|(?:baiss|descend|r[eé]dui|diminu)\p{L}*\s+de)\s+${WATTS}`, "iu"),
];

function parseDeltaPower(q: string): number | undefined {
  const first = (patterns: readonly RegExp[]) => patterns.map((p) => q.match(p)?.[1]).find((w) => w !== undefined);
  const less = first(LESS_POWER);
  if (less) return -Number(less);
  const more = first(MORE_POWER);
  return more ? Number(more) : undefined;
}

function parseDurationS(q: string): number | undefined {
  const clock = q.match(/\b(\d{1,2}):([0-5]\d)\b/);
  if (clock?.[1] && clock[2]) {
    const total = Number(clock[1]) * 60 + Number(clock[2]);
    if (total > 0) return total;
  }
  const hours = q.match(/(?<!\p{L})(\d+(?:[.,]\d+)?|an|one|une)\s*(?:hours?|hrs?|heures?)(?!\p{L})/iu);
  if (hours?.[1]) {
    const n = /^\d/.test(hours[1]) ? decimal(hours[1]) : 1;
    if (n > 0) return Math.round(n * 3600);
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

const ZONE_NAMES: readonly [RegExp, number][] = [
  [/(?<!\p{L})(?:recovery|r[eé]cup[eé]ration|r[eé]cup)(?!\p{L})/iu, 1],
  [/(?<!\p{L})endurance(?!\p{L})/iu, 2],
  [/(?<!\p{L})tempo(?!\p{L})/iu, 3],
  [/(?<!\p{L})(?:threshold|seuil|sweet\s*spot)(?!\p{L})/iu, 4],
  [/(?<!\p{L})(?:vo2(?:\s*max)?|pma)(?!\p{L})/iu, 5],
  [/(?<!\p{L})(?:anaerobic|ana[eé]robie)(?!\p{L})/iu, 6],
];

/** "zone 2", "Z3", "endurance", "seuil": the zone named in a question (1 to 6). */
function parseZone(q: string): number | undefined {
  const numbered = q.match(/(?<!\p{L})(?:zone\s*|z)([1-6])(?!\d)/iu);
  if (numbered?.[1]) return Number(numbered[1]);
  return ZONE_NAMES.find(([pattern]) => pattern.test(q))?.[1];
}

export function parseQuestion(text: string): ParsedQuestion {
  // Speech recognition and phone keyboards often produce curly apostrophes.
  const q = text.trim().replace(/[‘’]/g, "'");
  const out: ParsedQuestion = { intent: "unknown" };

  const remainingKm = parseRemainingKm(q);
  if (remainingKm !== undefined) out.remainingKm = remainingKm;

  const durationS = parseDurationS(q);
  if (durationS !== undefined) out.durationS = durationS;

  const delta = parseDeltaPower(q);
  const target = q.match(/(\d{2,4})\s*w(?:atts?)?\b/i);
  if (delta !== undefined) out.deltaPower = delta;
  else if (target?.[1]) out.targetPower = Number(target[1]);

  const zone = parseZone(q);
  if (zone !== undefined) out.zone = zone;

  const hold = HOLD.test(q) || HOLD_FR.test(q);
  // "How long can I hold 300 W?" is a hold question; "can I hold 300 W for 20 min?" is an attack with a duration.
  if (hold && out.durationS === undefined && out.deltaPower === undefined) out.intent = "hold";
  else if (out.targetPower !== undefined || out.deltaPower !== undefined) out.intent = "attack";
  else if (hold) out.intent = "hold";
  else if (AHEAD.test(q) || AHEAD_FR.test(q)) out.intent = "ahead";
  else if (BRIDGE.test(q) || BRIDGE_FR.test(q)) out.intent = "bridge";
  else if (PELOTON.test(q) || PELOTON_FR.test(q)) out.intent = "peloton";
  else if (RIVAL.test(q) || RIVAL_FR.test(q)) out.intent = "rival";
  else if (out.zone !== undefined || ZONE.test(q) || ZONE_FR.test(q)) out.intent = "zone";
  else if (ATTACK.test(q) || ATTACK_FR.test(q)) out.intent = "attack";
  else if (STATUS.test(q) || STATUS_FR.test(q)) out.intent = "status";
  if (out.intent === "hold" && (HORIZON.test(q) || HORIZON_FR.test(q))) out.horizon = true;
  return out;
}
