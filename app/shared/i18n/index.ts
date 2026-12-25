import { FR } from "./fr";
import { frenchSpaces } from "./typography";

/**
 * Two languages, English (the source) and French.
 *
 * Strings are written in English in the code and wrapped in t(): the English text is the key, so the code
 * stays readable and a missing translation falls back to English. Values go in {placeholders}, never in the
 * key. tests/i18n.test.ts checks that every key used in the code has a French entry, and the reverse.
 *
 * The current language is module state, set from the settings in both processes (see App.tsx and
 * app/main/index.ts). Call t() while rendering, never at module load, or the text will not follow a change.
 */
export type Language = "en" | "fr";

export const LANGUAGES: readonly { code: Language; label: string }[] = [
  { code: "en", label: "English" },
  { code: "fr", label: "Français" },
];

export const isLanguage = (value: unknown): value is Language => value === "en" || value === "fr";

/** Language of a system locale such as "fr-CA" or "en-GB" (French or English, English by default). */
export const languageFromLocale = (locale: string | undefined): Language =>
  locale?.toLowerCase().startsWith("fr") ? "fr" : "en";

let current: Language = "en";

export function setLanguage(language: Language): void {
  current = language;
}

export function getLanguage(): Language {
  return current;
}

/** BCP 47 locale for number and date formatting. */
export function locale(language: Language = current): string {
  return language === "fr" ? "fr-FR" : "en-US";
}

export type Params = Record<string, string | number>;

/** A value put in a sentence: 7.5 is written "7,5" in French. */
const written = (value: string | number | undefined, language: Language): string =>
  typeof value === "number" && !Number.isInteger(value) ? value.toLocaleString(locale(language)) : String(value);

/** Translates an English source string into the current language. */
export function t(text: string, params?: Params, language: Language = current): string {
  const template = language === "fr" ? (FR[text] ?? text) : text;
  return params ? template.replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? written(params[name], language) : match)) : template;
}

/**
 * Picks the singular or plural English form by the rules of the current language (in French 0 and 1 are
 * singular, in English only 1), then translates it. `{n}` holds the count.
 */
export function tn(count: number, one: string, other: string, params?: Params, language: Language = current): string {
  const form = new Intl.PluralRules(locale(language)).select(count) === "one" ? one : other;
  return t(form, { n: count, ...params }, language);
}

/** A sentence of the coach as the screen shows it: in French, a figure stays with its unit and "?" with its word. */
export function typeset(sentence: string, language: Language = current): string {
  return language === "fr" ? frenchSpaces(sentence) : sentence;
}
