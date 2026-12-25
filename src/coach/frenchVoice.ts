/**
 * Spells the French words that Supertonic reads letter by letter the way they sound ("watts" loses its t, "soixante"
 * gets an x), after the numbers are in words. For that voice only: the screen, the system voices and Pocket keep the
 * real spelling. Each line was chosen by listening to the phonemes of the audio (see docs/AI-DESIGN.md).
 */
const RESPELLED: [RegExp, string][] = [
  [/\bwatts?\b/gi, "watte"],
  [/\bsoixante/gi, "soissante"],
  // The t of "vingt" is heard in "vingt-cinq" and "vingt et un", not in "vingt pour cent" nor in "quatre-vingt-un".
  [/(?<!quatre-)\bvingt(?=-| [aeiouhéê])/gi, "vinte"],
  [/\bvingts?\b/gi, "vint"],
  [/\b(di|si)x(?= [b-df-gj-np-tv-xz])/gi, "$1"],
  [/\bdix-huit/gi, "diz-huit"],
  [/\bdix-sept/gi, "dissept"],
  [/\bpartiel\b/gi, "parciel"],
  [/\bvident\b/g, "vide"],
  [/\bsprint\b/gi, "sprinte"],
];

export function respellFrench(text: string): string {
  return RESPELLED.reduce((out, [pattern, respelled]) => out.replace(pattern, respelled), text);
}
