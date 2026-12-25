import { expect } from "vitest";
import { typeset } from "../../app/shared/i18n";
import { spellNumbers } from "../../src/coach/numberWords";
import { toSpokenText } from "../../src/coach/spoken";

/** Four lines of the race window, under the verdict: more can only be read by scrolling. Measured with its own font. */
const FOUR_LINES = 153;

const VERDICT = /\b(?:Oui|Limite|Non) : /g;
const ENGLISH = /\b(?:the|you|your|and|of|with|is|are|to|at|in|for|from|hold|power|reserve|climb|ahead|behind|riders?|finish|stay|under|over|about)\b/i;

/** A figure and what it counts, with its plural: none under two in French, "0 seconde", "1,5 kilomètre". */
const COUNTED = /(\d+(?:,\d+)?) (?:watt|seconde|minute|heure|mètre|kilomètre|pulsation|coureur)(s?)(?!\p{L})/gu;

/** What a voice would read as a sign or as letters, once the figures are in words. */
const NOT_A_WORD = /[\d%/·+*°=<>()[\]«»–—]|(?<![\p{L}’'])(?:kg|km|kJ|bpm|rpm|tr|min|max|cat|[b-xzB-Z])(?![\p{L}’'])/u;

/** What holds for every French sentence the code writes, whatever its figures: to read, and to hear. */
export function expectGoodFrench(text: string): void {
  expect(text, "typographic apostrophe, ordinary spaces (typeset() adds the others), no dash, a decimal comma").not.toMatch(/['"“”—\u00a0\u202f]| {2}|\d\.\d/);
  expect(text.replace("Sauce for Zwift", ""), "French words only").not.toMatch(ENGLISH);
  const verdicts = text.match(VERDICT) ?? [];
  expect(verdicts.length, `one verdict: ${text}`).toBeLessThanOrEqual(1);
  expect(text.replace(verdicts[0] ?? "", "").length, text).toBeLessThanOrEqual(FOUR_LINES);

  const spoken = toSpokenText(text, "fr");
  expect(toSpokenText(typeset(text, "fr"), "fr"), "the same words with no-break spaces").toBe(spoken);
  expect(spoken, "no empty decimal").not.toMatch(/\d,0(?!\d)/);
  for (const [counted, n, s] of spoken.matchAll(COUNTED)) expect(s, `${counted}: ${spoken}`).toBe(Number(n!.replace(",", ".")) < 2 ? "" : "s");
  expect(spellNumbers(spoken, "fr").replace(/catégorie [A-E]\b/g, ""), "units and signs in words").not.toMatch(NOT_A_WORD);
}
