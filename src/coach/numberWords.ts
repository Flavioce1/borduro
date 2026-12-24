import type { Language } from "./language";

/**
 * Spells the numbers of a sentence out in words before a neural voice reads it.
 *
 * The neural voice reads characters, not numbers: given "340" it sometimes says "350" or "three forty".
 * A coach that misreads a figure is worse than a robotic one, so every figure reaches the voice as words,
 * computed here, never guessed by the model. System voices read digits correctly and keep them.
 */

const EN_ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

const FR_ONES = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf"];
const FR_TENS = ["", "dix", "vingt", "trente", "quarante", "cinquante", "soixante"];

function englishBelow1000(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (hundreds) parts.push(`${EN_ONES[hundreds]} hundred`);
  if (rest || !hundreds) {
    if (rest < 20) parts.push(EN_ONES[rest] as string);
    else parts.push(EN_TENS[Math.floor(rest / 10)] + (rest % 10 ? `-${EN_ONES[rest % 10]}` : ""));
  }
  return parts.join(" ");
}

function english(n: number): string {
  if (n < 1000) return englishBelow1000(n);
  const scales: [number, string][] = [[1e9, "billion"], [1e6, "million"], [1e3, "thousand"]];
  const parts: string[] = [];
  let rest = n;
  for (const [size, name] of scales) {
    if (rest >= size) {
      parts.push(`${englishBelow1000(Math.floor(rest / size))} ${name}`);
      rest %= size;
    }
  }
  if (rest) parts.push(englishBelow1000(rest));
  return parts.join(" ");
}

function frenchBelow100(n: number): string {
  if (n < 20) return FR_ONES[n] as string;
  const tens = Math.floor(n / 10);
  const unit = n % 10;
  // 70-79 and 90-99 count on from sixty and eighty: soixante-dix, quatre-vingt-onze.
  if (tens === 7 || tens === 9) {
    const base = tens === 7 ? "soixante" : "quatre-vingt";
    const teen = FR_ONES[10 + unit] as string;
    return tens === 7 && unit === 1 ? "soixante et onze" : `${base}-${teen}`;
  }
  if (tens === 8) return unit ? `quatre-vingt-${FR_ONES[unit]}` : "quatre-vingts";
  const word = FR_TENS[tens] as string;
  if (!unit) return word;
  return unit === 1 ? `${word} et un` : `${word}-${FR_ONES[unit]}`;
}

/** `last` is false when a scale word follows ("deux cent mille"): then "cent" and "vingt" take no s. */
function frenchBelow1000(n: number, last = true): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  let restWords = rest || !hundreds ? frenchBelow100(rest) : "";
  if (!last && restWords === "quatre-vingts") restWords = "quatre-vingt";
  if (!hundreds) return restWords;
  const head = hundreds === 1 ? "cent" : `${FR_ONES[hundreds]} cent${rest === 0 && last ? "s" : ""}`;
  return restWords ? `${head} ${restWords}` : head;
}

function french(n: number): string {
  if (n < 1000) return frenchBelow1000(n);
  const parts: string[] = [];
  let rest = n;
  for (const [size, one, many] of [[1e9, "un milliard", "milliards"], [1e6, "un million", "millions"]] as const) {
    if (rest >= size) {
      const count = Math.floor(rest / size);
      parts.push(count === 1 ? one : `${frenchBelow1000(count)} ${many}`);
      rest %= size;
    }
  }
  if (rest >= 1000) {
    const count = Math.floor(rest / 1000);
    parts.push(count === 1 ? "mille" : `${frenchBelow1000(count, false)} mille`);
    rest %= 1000;
  }
  if (rest) parts.push(frenchBelow1000(rest));
  return parts.join(" ");
}

/** A whole number in words; numbers too large for a coach sentence keep their digits. */
export function integerWords(n: number, language: Language): string {
  if (!Number.isSafeInteger(n) || n < 0 || n >= 1e12) return String(n);
  return language === "fr" ? french(n) : english(n);
}

/** Digits after the decimal mark are read one by one, as people say them: "4.25" is "four point two five". */
function decimalWords(whole: string, fraction: string, language: Language): string {
  const head = integerWords(Number(whole), language);
  // French reads short fractions as a number ("4,25" is "quatre virgule vingt-cinq") unless they start with 0.
  if (language === "fr") {
    const tail = fraction.length <= 2 && !fraction.startsWith("0")
      ? integerWords(Number(fraction), "fr")
      : [...fraction].map((d) => integerWords(Number(d), "fr")).join(" ");
    return `${head} virgule ${tail}`;
  }
  return `${head} point ${[...fraction].map((d) => integerWords(Number(d), "en")).join(" ")}`;
}

/** Feminine nouns the coach counts: "une minute", "vingt et une secondes". */
const FRENCH_FEMININE = /^[\s\u00a0]+(?:minute|seconde|heure|pulsation|semaine|fois|course|sortie|montée|descente)s?(?!\p{L})/u;

/**
 * A number in digits, read as the check of the coach's sentences reads it (figures.ts), whatever the language: a comma
 * or a space before exactly three digits groups thousands ("1,200", "1 200"), any other comma or point is a decimal
 * mark. The voice must say the number that was checked. Letters glued to it make it a name ("A340", "3x").
 */
const DIGITS = /(?<![\p{L}\d])(\d{1,3}(?:[,\u00a0\u202f ]\d{3})+(?!\d)|\d+)(?:[.,](\d+))?(?![\p{L}\d])/gu;

/** Replaces each number of the text by its words. */
export function spellNumbers(text: string, language: Language): string {
  return text.replace(DIGITS, (match, whole: string, fraction: string | undefined, at: number) => {
    const digits = whole.replace(/\D/g, "");
    if (digits.length > 12) return match;
    if (fraction) return decimalWords(digits, fraction, language);
    const words = integerWords(Number(digits), language);
    return language === "fr" && FRENCH_FEMININE.test(text.slice(at + match.length)) ? words.replace(/un$/, "une") : words;
  });
}
