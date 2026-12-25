import { writeNumbers } from "./spokenNumbers";

/**
 * Puts a question in the form the rules read: lower case, no accents, numbers in digits, and without what a rider
 * out of breath and a speech recognizer add to it (hesitations, repeated words, homophones, numbers cut in two).
 * Only for the rules: the rider and the language model always get the question as it was heard.
 */

/** Words written for others that sound the same, where only one of them makes sense in a question to a coach. */
const HOMOPHONES: readonly [RegExp, string][] = [
  [/(\d)\s*(?:w|wh?at?t?'?e?s|watt|what|wat|wards|words|ouat+e?s?|volts?|vat+s?)\b(?!\s*(?:\/|par|per|a)\s*k)/g, "$1 w"],
  // "320 mois", "20 boîtes de pluie", "350 h": nobody counts months or boxes in a race.
  [/(?<![\d.,])(\d{2,4}) ?(?:mois|boites?|bois|euros?|€|walks?|walked)(?![a-z])/g, "$1 w"],
  [/(?<![\d.,])([1-9]\d\d) ?h\b(?! ?\d)/g, "$1 w"],
  [/\bw de mois\b/g, "w de moins"],
  [/\bw de (?:pluie|plu|pu)\b/g, "w de plus"],
  // French.
  [/\bau seul\b(?=\s*[?.,!]|$| (?:ou|la|encore|depuis))/g, "au seuil"],
  [/^(?:et )?jacques?\b(?=\s*[?.,!]|$| (?:maintenant|la|ici|ou|quand|dans|sur|des))/g, "j'attaque"],
  [/\bt'nir\b|(?<=\b(?:peux|peut|vais|dois|pourrais) )venir(?= (?:combien|longtemps|encore|ca\b|comme ca))/g, "tenir"],
  [/\b(la|cette|une|prochaine|derniere) (?:brosse|boss)\b/g, "$1 bosse"],
  [/\b(?:le |la |les |l')?(?:chapp?ee?s?|echapee?s?)\b/g, "l'echappee"],
  [/\bde vent\b/g, "devant"],
  [/\bcombien tant\b/g, "combien de temps"],
  [/\bpell?e(?:tt?| t)on\b/g, "peloton"],
  [/\ba la tack\b/g, "a l'attaque"],
  [/\bdu jeu\b/g, "du jus"],
  [/\bmes gens\b/g, "mes jambes"],
  [/\bles rues\b/g, "les roues"],
  [/\b(il s'est |il va |ils vont )(?:traquer?|traques?)\b/g, "$1craquer"],
  [/\b(haut|bout) de la moitie\b/g, "$1 de la montee"],
  // Before a rider only: "il faut quoi maintenant ?" asks for a power.
  [/\bil faut quoi (?!(?:pour|faire|que|comme|je|on|moi|la|de|en|a|au|d'|dans|sur|pendant|avant|apres|jusqu\w*|ici|maintenant|encore|alors|donc|si|exactement|vraiment)\b)(?=[a-z])/g, "il vaut quoi "],
  [/\bpendant de (?:minutes?|nuits?)\b/g, "pendant 2 min"],
  [/\b(zone \d) de (?=minutes?\b)/g, "$1 2 "],
  [/\bcarbone ?ise(?:e|s)?\b/g, "carbonise"],
  [/\bzone (?:cat|quatres)\b/g, "zone 4"],
  [/\bzone (?:saint|sein|sain)\b/g, "zone 5"],
  // French of Quebec, and words run together.
  [/(\w)-tu\b(?= (?!crois|penses|vois|sais))/g, "$1"],
  [/\b(?:chu|chui|chuis|j'suis|ch'suis)\b/g, "je suis"],
  [/\by m'/g, "il m'"],
  [/\by'? ?en a\b/g, "il y en a"],
  // English.
  [/\b(?:fresh|thresh|press|flesh) ?h?old\b/g, "threshold"],
  [/\ba tack\b|(?<=\bi )tack\b/g, "attack"],
  [/(?<=\bi )(?:print|sprinkle)\b/g, "sprint"],
  [/(?<=\b(?:i|to|still) )(?:old|whole)\b/g, "hold"],
  [/\bhow hot (?=(?:can|could|should) i\b)/g, "how hard "],
  [/\b(what can i|can i) (?:hope|hop)\b(?! (?:to|on|onto|back|up|out|across|over|in|that|for (?:an? |the )?(?:podium|top|win))\b)/g, "$1 hold"],
  [/\bthat gay\b/g, "that guy"],
  [/\b(more|any|next|this) he[ea]ls?\b/g, "$1 hill"],
  [/\bin (?:a|the) spree\b/g, "in the sprint"],
  [/\bam i coach(?:ed)?\b/g, "am i cooked"],
  [/\bw per min(?:ute)?\b/g, "w for 1 min"],
  [/\bfridge\b/g, "bridge"],
  [/\bnot (?=\d+ w off\b)/g, "knock "],
  [/\bi'm sad (?=at \d)/g, "i'm sat "],
  [/\b(how long|combien de temps)\W+a (?=\d)/g, "$1 at "],
  [/\bexcel(?:l?e)?[ -]?rate\b/g, "accelerate"],
  [/\bstain (?=it|this|that)/g, "sustain "],
  [/(?<=\b(?:totally|completely|all) )spend\b/g, "spent"],
  [/\bout of guess\b/g, "out of gas"],
  [/\b(the|that|this) brake\b/g, "$1 break"],
  [/\b(this|the|my|next|last) (?:crime|clime|clim)\b/g, "$1 climb"],
  [/\b(this|the|my) grip\b/g, "$1 group"],
  [/\b(the|my) thank\b/g, "$1 tank"],
  [/\bmy (?:lakes|lags)\b/g, "my legs"],
  [/\bmy will\b/g, "my wheel"],
  [/\ba pool\b/g, "a pull"],
  [/\bh[ae]rd rate\b|\bhart rate\b/g, "heart rate"],
  [/\bhow many (?:cays|case|ks|k's)\b/g, "how many km"],
  // Numbers.
  [/\bzone (?:to|too|de)\b(?=\s*[?.,!]|$| (?:right|now|here|yeah|la|or|ou))/g, "zone 2"],
  [/\bzone for\b(?=\s*[?.,!]|$)/g, "zone 4"],
];

const HESITATIONS = /\b(?:e?uh+m*|h?um+|h+m+|er+m*|ah+|oh+|ben|bah|hein|heu+)\b[\s,.]*/g;
/** "je... je peux", "how far, how far to the top": said again, not said twice. Never numbers: "2 3 min" is two numbers. */
const SAID_AGAIN = /\b([a-z']+(?: [a-z']+){0,3})(?:[ ,]+\1)+(?![a-z'\d])/g;

/** What follows a power, and not a change: "I'm at 300. 20 watts more?" is not 320 W. */
const A_POWER = String.raw`(?=\s*w\b(?! (?:more|less|extra|(?:de|en) (?:plus|moins)))| (?:for|pendant|sur) \d)`;
const NUMBERS: readonly [RegExp, string][] = [
  // "1,000 watts", "1 200 W", "1 200 m".
  [/(?<![\d.,]|\d )(\d)[ ,.](\d{3})(?=\s*(?:w|m|met(?:er|re)s?)\b)/g, "$1$2"],
  // One power written in two numbers: "300 20 W", "3 20 W", "3,20 W". "250-300 W" is a range, left alone.
  [new RegExp(String.raw`\b([1-9])00[ ,.-]+(\d)${A_POWER}`, "g"), "$10$2"],
  [new RegExp(String.raw`\b([1-9])(?:00)?[ ,.-]+(\d\d)${A_POWER}`, "g"), "$1$2"],
  // Halves and quarters.
  [/\b(?:une? )?demi[- ]?heure\b|\bhalf (?:an|1) hour\b|\b(?:a )?half[- ]hour\b/g, "30 min"],
  [/\b(?:une? )?demi[- ]?minute\b|\bhalf (?:a|1) min(?:ute)?\b/g, "30 s"],
  [/\b(?:3 quarts? d'heure|3[- ]quarters of (?:an|1) hour)\b/g, "45 min"],
  [/\b(?:un )?quart d'heure\b|\b(?:a )?quarter (?:of )?(?:(?:an|1) )?hour\b/g, "15 min"],
  [/\b(?:a )?couple (?:of )?(?=min|k|sec|mile)/g, "2 "],
  [/\b(\d+)( (?:min(?:ute)?s?|mn|h(?:eure|our)?s?|k|km|kilomet(?:re|er)s?|bornes?|miles?)) (?:et demie?|and (?:a )?half)\b/g, "$1.5$2"],
  [/\b(\d+) (?:et demie?|and (?:a )?half) (?=min|mn|h|k|borne|mile)/g, "$1.5 "],
];

/** A rider catching their breath: "La montée dure. Combien de temps ?" is one question, cut in two by the recognizer. */
const ONE_BREATH = 9;
/** Asks by itself: in "They look tired. Do I go?", the first sentence only sets the scene. */
const ASKS =
  /^(?!(?:or|ou)\b)[^,;:]*\b(?:i|we|je|j|on (?!(?:the|this|that|his|her|my|a|some)\b)(?=[a-z])|y aller|moment|time to|(?:it|good|the) time)\b|^(?:go(?! on\b)|attack|attaque|sprint|follow|(?:il )?faut)\b/;
/** Cut before its end: "How hard. Can I go for 5 minutes?", "When will. I crack?". */
const UNFINISHED = /^(?:if|si)\b|\b(?:(?:how|what(?:'s)?|which|quel\w*|combien|comment)(?: [\w']+){0,2}|i|je|we|to|the|le|les|do|did|will|or|ou)\W*$/;
/** "Do I go? They look tired.": the scene comes after the question, and is put back before it. */
const SCENE_LAST = /^(.*\?) ([^?]+)$/;
/** After a question and without a question mark of its own, "I'm tired." asks nothing. */
const SAYS = /^(?:i|je|j)\b/;
const isScene = (scene: string, question: string) =>
  SAYS.test(scene) ? ASKS.test(question) || !UNFINISHED.test(question) : ASKS.test(question) && !ASKS.test(scene);
function joinPieces(text: string): string {
  const [, question, scene] = text.match(SCENE_LAST) ?? [];
  if (question && scene && isScene(scene, question)) return `${scene.replace(/[.!]*$/, ".")} ${joinPieces(question)}`;
  if (text.split(" ").length > ONE_BREATH) return text;
  return text.split(/(?<=[.?!]) /).reduce((said, next) => {
    const twoSentences = ASKS.test(next) && !UNFINISHED.test(said);
    return `${twoSentences ? said : said.replace(/[.?!]+$/, "")} ${next}`;
  });
}

const replaceAll = (text: string, table: readonly [RegExp, string][]) => table.reduce((t, [pattern, to]) => t.replace(pattern, to), text);

/** "3 cent cinquante watts", "trocent cinquante": a hundred half in digits, or badly spelled. */
const HUNDREDS = ["deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf"];
const wholeHundreds = (text: string) =>
  text.replace(/\b([2-9]) ?(?=cents? \p{L})/giu, (_, n: string) => `${HUNDREDS[Number(n) - 2]} `).replace(/\btro(?:is|s)?cents?\b/gi, "trois cent");

const withoutHesitations = (text: string) => writeNumbers(wholeHundreds(text)).replace(/\.{2,}|…/g, " ").replace(HESITATIONS, " ").replace(/\s+/g, " ").trim();
const repaired = (said: string) => replaceAll(replaceAll(said.replace(SAID_AGAIN, "$1"), HOMOPHONES), NUMBERS);

/** What the rider said, sentence by sentence: "He looks fine. Chest hurts." is about two people. */
export function readable(text: string): string {
  return repaired(withoutHesitations(text));
}

/** The question as the rules of quantities.ts and intents.ts read it: a short one cut in pieces is one question. */
export function readableQuestion(text: string): string {
  return repaired(joinPieces(withoutHesitations(text)));
}
