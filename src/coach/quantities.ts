/**
 * Reads the numbers of a question: powers, durations, the distance to the finish and the zone, in French and English.
 * Everything here works on the text given by `readableQuestion` (heard.ts): lower case, no accents, numbers in digits.
 *
 * A number is only used when the question says what it is. "I'm at 250 W, can I attack?" names the current power, not
 * a target; "the climb is 3 km long" is not the distance to the finish. Read as such, they would give a sure answer
 * to a question the rider never asked.
 */

import { GAP } from "./intentWords";

/** "4.5" or "4,5" (French decimal comma). */
const decimal = (text: string) => Number(text.replace(",", "."));
const NUMBER = String.raw`(?<![\d.,])(\d+(?:[.,]\d+)?)`;
const first = (q: string, patterns: readonly RegExp[]) => patterns.map((p) => q.match(p)).find((m) => m !== null);

const DISTANCE = String.raw`${NUMBER} ?(km|k|kms|kilomet(?:er|re)s?|kays?|bornes?|miles?|m|met(?:er|re)s?)\b(?! ?(?:\/ ?h|a l'heure|par heure|per hour|an hour))`;
/** "3 km of climbing": the length of something on the road, not what is left. */
const OF_A_FEATURE = String.raw`(?! (?:de|of|d'|a|in|dans) ?(?:the |la |l'|cette |this )?(?:mont|bosse|cote|col\b|descent|descend|plat|climb|hill|ascension|flat))`;
const END = String.raw`(?:finish|line|end|banner|arrivee|ligne|fin|bout|flamme|banderole)`;
const LEFT_BEFORE = String.raw`(?:last|final|finish(?: line)? (?:is )?in|remaining:?|derniers?|arrivee (?:est )?(?:dans|a)|(?:il )?(?:me |nous |m'en )?reste(?: encore| plus que| que)?|encore|plus que|only|under|less than|moins de)`;
const REMAINING: readonly RegExp[] = [
  new RegExp(String.raw`${DISTANCE} (?:to (?:go|ride|the ${END})|left|remaining|out\b|(?:from|before|until|till) (?:the )?${END}|restants?|(?:avant|jusqu'a|de|pour) (?:l'|la |le )?${END})`),
  new RegExp(String.raw`\b${LEFT_BEFORE} ${DISTANCE}${OF_A_FEATURE}`),
  // Said first, on its own: "600 m, start the sprint?", "5 km quelle puissance ?".
  new RegExp(String.raw`^${DISTANCE}(?=[,.;:]| (?:how|what|quel\w*|combien)\b)`),
];
const LAST_ONES = /(?<![\d.,])(\d+(?:[.,]\d+)?) (?:derniers|last|final) (km|k|kilomet(?:er|re)s|bornes|miles|met(?:er|re)s)\b/;
const LAST_ONE = /\b(?:(?:last|final) (?:km?|kilomet(?:er|re))|derniere? (?:km|kilometre|borne)|flamme rouge)\b(?! (?:of|de) (?:the )?(?:climb|mont|bosse|cote|col))/;

function toKm(value: string, unit: string): number | undefined {
  const n = decimal(value);
  if (/^mile/.test(unit)) return Math.round(n * 160.9344) / 100;
  if (/^m/.test(unit)) return n >= 50 ? n / 1000 : undefined;
  return n;
}

/** Distance to the finish (km), only when the question says so. */
export function readRemainingKm(q: string): number | undefined {
  const said = first(q, REMAINING) ?? q.match(LAST_ONES);
  if (said?.[1] && said[2]) return toKm(said[1], said[2]);
  if (/\b(?:last|final|dernier) mile\b/.test(q)) return toKm("1", "mile");
  return LAST_ONE.test(q) ? 1 : undefined;
}

const WATTS = String.raw`(?<![\d.,])(\d{1,4})(?: ?w)\b(?! ?/ ?k)`;
const MORE = String.raw`(?:more|extra|harder|higher|de plus|en plus|de mieux|de rab|supplementaires?|above(?! (?:cp|ftp|threshold|my)))`;
const LESS = String.raw`(?:less|fewer|lower|easier|de moins|en moins)`;
/** "Increase MY POWER by 30 W": what changes, said between the verb and the change. */
const WHAT = String.raw`(?: (?:(?:my|the|ma|la|mon|le) |l')(?:power|output|effort|pace|watts?|puissance|allure|rythme))?`;
const RAISE = String.raw`(?:another|an extra|extra|(?<!\bau )(?<!\bau)plus|add(?:ing)?|up(?: by)?|(?:increase|raise|go up|lift)(?:${WHAT}| \w+) by|r?ajout\w*|(?:mont|augment|accel|remont)\w*${WHAT} de|(?:en )?remet\w*|(?:en )?rajout\w*)`;
// Not "drop to 200 W": that is the power to come down to.
const CUT = String.raw`(?:minus|moins|down(?: by)?|(?:drop|lower|reduce|cut|ease (?:off|up)|back off|dial (?:it )?back|shave|take off|knock off)(?: (?!to\b)\w+|${WHAT} by)?(?: by)?|(?:baiss|descend|redui|diminu|retir|enlev|lach|relach|ralenti|perd)\w*(?:${WHAT} de|(?: un peu)?(?:,? (?:genre|disons|de))?)|lev\w+(?: un peu)? le pied de)`;
const MORE_POWER: readonly RegExp[] = [
  new RegExp(String.raw`\+ ?${WATTS}`),
  new RegExp(String.raw`${WATTS} ${MORE}\b`),
  new RegExp(String.raw`(?<![\d.,])(\d{2,3}) (?:more|extra) w\b`),
  new RegExp(String.raw`(?<![\d.,])(\d{2,3}) (?:de plus|de mieux|more|extra)\b(?! (?:min|sec|k|met|mile|heure|hour))`),
  new RegExp(String.raw`\b${RAISE} ${WATTS}`),
];
const LESS_POWER: readonly RegExp[] = [
  new RegExp(String.raw`(?<![\d\w] ?)[-−] ?${WATTS}`),
  new RegExp(String.raw`${WATTS} ${LESS}\b`),
  new RegExp(String.raw`(?<![\d.,])(\d{2,3}) (?:less|fewer) w\b`),
  new RegExp(String.raw`(?<!\bau )(?<!\bau)\b${CUT} ${WATTS}`),
  new RegExp(String.raw`\b(?:knock|take|drop|shave|cut|lose) (?:about )?${WATTS} off\b`),
];

/** The power the rider is at, or a threshold they recall: said to set the scene, never the power asked about. */
const SCENE = [
  String.raw`\b(?:i'?m|i am|we'?re|we are|je suis|j'?suis|chuis?|on est|la)(?: (?:already|now|currently|deja|actuellement|la|en ce moment|only|just|about|around|sat|sitting|stuck|cruising|riding|still|encore|cale|scotche))* (?:at|on|doing|pushing|holding|averaging|making|a|vers|autour de) (?:about |around |environ |peu pres )?(\d{2,4})(?: ?w\b)?(?! (?:more|less|de plus|de moins))`,
  String.raw`\b(?:je|j') ?(?:fais|roule a|tourne a|pousse|developpe|sors)(?: deja| la)? (\d{2,4})(?: ?w\b)(?= (?:la|en ce moment|depuis|actuellement|et|mais)\b|\s*[,.;])`,
  String.raw`\b(?:been|usually|normally|d'habitude|normalement|j'etais|j'ai)(?: (?:sat|sitting|stuck|riding|holding|cale|deja))? (?:at|on|a|sur)? ?(\d{2,4})(?: ?w\b)?(?: (?:for|depuis|pendant|au compteur depuis) \d+ ?(?:min\w*|mn|s\w*|h\w*))?`,
  String.raw`\bat (\d{2,4})(?: ?w\b)? (?:normally|usually)`,
  String.raw`\b(?:says?|said|told me|dit|conseille|demande)(?: \w+){0,2} (\d{2,4})(?: ?w\b)? (?:max\w*|tops|at most|pas plus)`,
  String.raw`\b(?:ftp|cp|threshold|seuil|pma|map|average|moyenne)(?: (?:is|est|of|de|a|at|=|:))* (\d{2,4})(?: ?w\b)?`,
].map((p) => new RegExp(p, "g"));

/** A number that is a heart rate, a cadence or a speed. */
const OTHER_NUMBERS =
  /\b(?:heart(?: ?rate)?(?:'s)?|hr|pulse|cardio|coeur|fc|pouls|cadence|speed|vitesse)(?: (?:is|est|at|a|of|de|now|monte|=|:|\w+ing))* \d+|\d+ (?:au |de )(?:cardio|coeur|pouls)\b|\d+ ?(?:bpm|rpm|tr\/min|tours|beats|battements|puls\w*|%|pour 100|per ?cent|kcal|calories|grams?|grammes?|kg|kilos?|ans|years)\b|\d+(?:[.,]\d+)? ?(?:km ?\/ ?h|k?mph|kph|km ?h\b|kilometres? ?(?:a l'|\/ ?|par )heure|a l'heure)/g;

/** What riders ask of a bare number that can only be a power: "280, too much?". Not "too early", said of a distance. */
const HOLDABLE = String.raw`ok|okay|doable|sustainable|alright|too (?:much|hard)|trop(?! t(?:ot|ard))|jouable|faisable|tenable|ca (?:passe|tient)`;
/** A power without its unit: "can I hold 320?", "300 for 2 min". Three digits, after a verb of effort or before a duration. */
const BARE_POWER: readonly RegExp[] = [
  /\b(?:at|hold|holding|do|doing|push|pushing|to|go|ride|keep|sustain|a|tenir|tiens|faire|fais|pousser|pousse|passer|mettre|garder|envoyer|(?:trop(?: dur)?|too (?:much|hard)),?)(?: at| a)? ([1-9]\d\d|1[0-4]\d\d)(?![\d.,]*\d)(?! ?(?:k|km|m|min|mn|s|sec|h|met|minutes?|seconde?s?|heures?|hours?|miles?|bornes?|of|de)\b)/,
  /(?<![\d.,])([1-9]\d\d)(?= (?:for|pendant|sur|pour|during) \d)/,
  new RegExp(String.raw`(?<![\d.,])([1-9]\d\d)(?= (?:is|seems|c'est|avant|before)\b|,? (?:(?:is (?:it|that)|c'est) )?(?:${HOLDABLE})\b)`),
  /\b(?:min(?:ute)?s? (?:of|at|a|de)|would|will) ([1-9]\d\d)\b/,
];

/** "30 W above my threshold": counted from the threshold, neither a power of 30 W nor 30 W more than now. */
const FROM_THRESHOLD = new RegExp(
  String.raw`${WATTS} (?:(above|over|more than|higher than|de plus que|plus haut que|au[- ]?dessus|sur)|under|below|less than|lower than|de moins que|(?:au|en)[- ]?dessous|sous)` +
    String.raw` (?:de |du |d')?(?:my |the |mon |ma |le |la |l')?(?:threshold|ftp|cp|critical power|seuil|puissance critique)\b`,
);

export interface Powers {
  targetPower?: number;
  deltaPower?: number;
  overThreshold?: number;
}

/** The power asked about: a change ("80 W more"), a power to reach ("at 320 W") or one counted from the threshold. */
export function readPower(question: string): Powers {
  const [, watts, above] = question.match(FROM_THRESHOLD) ?? [];
  if (watts) return { overThreshold: above ? Number(watts) : -Number(watts) };
  const asked = SCENE.reduce((q, scene) => q.replace(scene, " "), question.replace(OTHER_NUMBERS, " ")).replace(/\s+/g, " ");
  const less = first(asked, LESS_POWER)?.[1];
  if (less) return { deltaPower: -Number(less) };
  const more = first(asked, MORE_POWER)?.[1];
  if (more) return { deltaPower: Number(more) };
  const target = (asked.match(/(?<![\d.,])(\d{2,4}) ?w\b(?! ?\/ ?k)/) ?? first(asked, BARE_POWER))?.[1];
  return target ? { targetPower: Number(target) } : {};
}

const SPAN = String.raw`(?<![\d.,])\d+(?:[.,]\d+)? ?(?:min(?:ute)?s?|mn|s(?:ec(?:onde?)?s?)?)`;
/** A time that is not the length of the effort asked about: "in 2 minutes", "for 40 minutes already", "after 1 hour". */
const NOT_AN_EFFORT =
  /\b(?:in|dans|after|apres|depuis|since|ca fait|il y a|y a|every|toutes les|been(?: \w+){0,5}|(?:roul|tien|pedal)\w* depuis) (?:about |environ |the last |les )?\d+(?:[.,]\d+)? ?(?:min(?:ute)?s?|mn|h(?:eure|our)?s?|s(?:ec(?:onde?)?s?)?)\b(?: ?\d{1,2}\b(?! ?(?:k|w|m)))?/g;

/** A gap to other riders, or a wait: "8 s ahead", "now or wait 2 min". Not an effort either. */
const GAP_OR_WAIT = new RegExp(String.raw`${GAP.source}|\b(?:wait|attend|patient)\w*(?: for| another| encore)? ${SPAN}\b`, "g");

/** Length of the effort asked about, in seconds: "for 2 min", "90 s", "2 min 30", "for 2:30". */
export function readDurationS(question: string): number | undefined {
  const q = question.replace(NOT_AN_EFFORT, " ").replace(GAP_OR_WAIT, " ");
  const seconds = (m: RegExpMatchArray | null, unit: number, then = 0) =>
    m?.[1] ? Math.round(decimal(m[1]) * unit + (m[2] ? Number(m[2]) * then : 0)) : 0;
  const total =
    seconds(q.match(/\b(\d{1,2}):([0-5]\d):[0-5]\d\b/), 3600, 60) ||
    seconds(q.match(/\b(\d{1,2}):([0-5]\d)\b/), 60, 1) ||
    seconds(q.match(/(?<![\d.,])(\d+(?:[.,]\d+)?) ?h(?:rs?|ours?|eures?)?(?![a-z])(?: ?(?:and |et )?(\d{1,2})\b(?! ?(?:k|w|bornes?|m(?:et|ile)))(?: ?min(?:ute)?s?)?)?/), 3600, 60) ||
    seconds(q.match(/(?<![\d.,])(\d{1,3}) ?(?:min(?:ute)?s?|mn|m) ?(?:(?:and|et) )?(\d{1,2})(?![\d.,]*\d| ?(?:km|kilom|k\b|w\b|bornes?|miles?|m(?:et|\b)))(?: ?(?:sec(?:onde?)?s?|s)\b)?/), 60, 1) ||
    seconds(q.match(/(?<![\d.,])(\d+(?:[.,]\d+)?) ?(?:(?:more|other|good|full|whole|bonnes?|petites?|autres?) )?(?:min(?:ute)?s?|mn)\b/), 60) ||
    seconds(q.match(/(?<![\d.,])(\d{1,4}) ?(?:sec(?:onde?)?s?|s)\b/), 1) ||
    (/\bbest minute\b|\b(?:meilleure|une) minute\b/.test(q) ? 60 : 0);
  return total > 0 ? total : undefined;
}

const ZONE_NAMES: readonly [RegExp, number][] = [
  [/\b(?:recovery|recuperation|recup)\b/, 1],
  [/\b(?:endurance|foncier)\b/, 2],
  [/\btempo\b/, 3],
  [/\b(?:threshold|seuil)\b/, 4],
  [/\b(?:vo2(?: ?max)?|vo 2|pma)\b/, 5],
  [/\b(?:anaerobic|anaerobie)\b/, 6],
];

/** "zone 2", "Z3", "endurance", "seuil": the zone named in a question (1 to 6). */
export function readZone(q: string): number | undefined {
  const numbered = q.match(/\b(?:zones? ?|z ?)([1-6])(?!\d)/);
  if (numbered?.[1]) return Number(numbered[1]);
  return ZONE_NAMES.find(([pattern]) => pattern.test(q))?.[1];
}
