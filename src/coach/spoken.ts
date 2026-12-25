import type { Language } from "./language";

/**
 * Rewrites an answer for the ear before speech synthesis: units in full words ("230 watts" rather than
 * "230 W", which voices read as "double-u"), no symbols or brackets, and pauses where the eye
 * would use a separator. The text shown on screen is left as it is.
 */

const NUMBER = String.raw`(\d+(?:[.,]\d+)?)`;

interface Unit {
  /** Symbol as written after a number. */
  pattern: string;
  en: [string, string];
  fr: [string, string];
}

/** Longest symbols first: "km/h" before "km", "W/kg" before "W". */
const UNITS: Unit[] = [
  { pattern: "W/kg", en: ["watt per kilo", "watts per kilo"], fr: ["watt par kilo", "watts par kilo"] },
  { pattern: "km/h", en: ["kilometer per hour", "kilometers per hour"], fr: ["kilomètre-heure", "kilomètres-heure"] },
  { pattern: "kJ", en: ["kilojoule", "kilojoules"], fr: ["kilojoule", "kilojoules"] },
  { pattern: "km", en: ["kilometer", "kilometers"], fr: ["kilomètre", "kilomètres"] },
  { pattern: "tr/min", en: ["revolution per minute", "revolutions per minute"], fr: ["tour par minute", "tours par minute"] },
  { pattern: "rpm", en: ["revolution per minute", "revolutions per minute"], fr: ["tour par minute", "tours par minute"] },
  { pattern: "bpm", en: ["beat per minute", "beats per minute"], fr: ["pulsation", "pulsations"] },
  { pattern: "min", en: ["minute", "minutes"], fr: ["minute", "minutes"] },
  { pattern: "W", en: ["watt", "watts"], fr: ["watt", "watts"] },
  { pattern: "h", en: ["hour", "hours"], fr: ["heure", "heures"] },
  { pattern: "m", en: ["meter", "meters"], fr: ["mètre", "mètres"] },
  { pattern: "s", en: ["second", "seconds"], fr: ["seconde", "secondes"] },
];

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

interface Words {
  about: string;
  to: string;
  percent: string;
  plus: string;
  minus: string;
  category: string;
  reserve: string;
  ahead: string;
  behind: string;
}

const WORDS: Record<Language, Words> = {
  en: { about: "about", to: "to", percent: "percent", plus: "plus", minus: "minus", category: "category", reserve: "reserve", ahead: "ahead", behind: "behind" },
  fr: { about: "environ", to: "à", percent: "pour cent", plus: "plus", minus: "moins", category: "catégorie", reserve: "réserve", ahead: "devant", behind: "derrière" },
};

/** Units and percentages in full words ("230 W" becomes "230 watts"); everything else is left as it is. */
export function unitsInWords(text: string, language: Language = "en"): string {
  let out = text.replace(new RegExp(String.raw`${NUMBER}\s?%`, "g"), `$1 ${WORDS[language].percent}`);
  for (const unit of UNITS) {
    const [one, many] = unit[language];
    const pattern = new RegExp(String.raw`${NUMBER}\s?${escape(unit.pattern)}(?![\p{L}\d/])`, "gu");
    out = out.replace(pattern, (_match, value: string) => `${value} ${value === "1" ? one : many}`);
  }
  return out;
}

export function toSpokenText(text: string, language: Language = "en"): string {
  const words = WORDS[language];
  const out = text
    // Markdown, emoji and quotation marks are never read well.
    .replace(/[*_#`]/g, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/[“”«»"]/g, "")
    // W′ is the anaerobic reserve: say "reserve" rather than "double-u prime".
    .replace(/\bW[′'’]\s*(reserve|balance)\b/gi, words.reserve)
    .replace(/\b(réserve|reserve)\s*W[′'’]/gi, "$1")
    .replace(/\bW[′'’]/g, words.reserve)
    // "1:30" is a duration, and the dash of "45–61 W" links two ends: read as a pause, it would give two figures.
    .replace(/(?<![\d:])(\d{1,2}):(\d{2})(?![\d:])/g, (_match, min: string, s: string) => {
      const parts = [Number(min) && `${Number(min)} min`, Number(s) && `${Number(s)} s`].filter(Boolean);
      return parts.join(" ") || "0 s";
    })
    // "1h05", with or without its "min", and "20-min best", where the unit is not after a space.
    .replace(/(?<![\p{L}\d])(\d{1,2})\s?h\s?(\d{2})(?!\d)(?:\s?min(?:ute)?s?(?!\p{L}))?/gu, (_match, h: string, min: string) => (Number(min) ? `${h} h ${Number(min)} min` : `${h} h`))
    .replace(/(\d)-min(?!\p{L})/gu, "$1-minute")
    // "5 min 0 s", copied from the facts by a model.
    .replace(/(?<=\d min) 0 s(?![\p{L}\d])/gu, "")
    .replace(/(?<=\d)(?:\s?–\s?|-)(?=\d)/g, ` ${words.to} `)
    // A signed time is a gap to another rider: "plus twelve seconds" does not say who is ahead.
    .replace(/(?<=^|[\s(])([+−-])\s?(\d+(?:[.,]\d+)?)\s?s(?![\p{L}\d])/gu, (_match, sign: string, s: string) => `${s} s ${sign === "+" ? words.ahead : words.behind}`)
    // Approximations and signs.
    .replace(/[≈~]\s*(?=\d)/g, `${words.about} `)
    .replace(new RegExp(String.raw`(^|[\s(])\+\s?(?=\d)`, "g"), `$1${words.plus} `)
    .replace(new RegExp(String.raw`(^|[\s(])[−-]\s?(?=\d)`, "g"), `$1${words.minus} `)
    .replace(/\bcat\.\s*/gi, `${words.category} `)
    .replace(/(?<![\p{L}\d])([A-E])\+/gu, `$1 ${words.plus}`)
    .replace(/\bmax\b\.?/gi, "maximum");

  const spoken = unitsInWords(out, language);
  return (language === "fr" ? spoken.replace(/\b(d|qu)e 1(?=\s\p{L})/giu, "$1'1") : spoken)
    // "2 min 30 s" is said "two minutes thirty". Other seconds, or a figure right after, keep the word.
    .replace(/(\d+ minutes?) (15|[2-5][05]) seconde?s(?!\s*\d)/g, "$1 $2")
    // A unit away from its number: "les 10 prochains km".
    .replace(/(?<![\p{L}\d])km(?![\p{L}\d/])/gu, language === "fr" ? "kilomètres" : "kilometers")
    // Separators meant for the eye become short pauses.
    .replace(/\s*[·•|—–]\s*/g, ", ")
    .replace(/\s*\(\s*/g, ", ")
    .replace(/\s*\)\s*(?=[.,;:!?]|$)/g, "")
    .replace(/\s*\)\s*/g, ", ")
    .replace(/\s+([,.;:!?])/g, (_m, mark: string) => (language === "fr" && /[;:!?]/.test(mark) ? ` ${mark}` : mark))
    .replace(/,\s*,/g, ",")
    .replace(/,\s*([.;:!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}
