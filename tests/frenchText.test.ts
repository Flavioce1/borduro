import { describe, expect, it } from "vitest";
import { t, typeset } from "../app/shared/i18n";
import { FR, FR_PARTS } from "../app/shared/i18n/fr";
import { frenchSpaces } from "../app/shared/i18n/typography";

const written = Object.values(FR_PARTS).flatMap((part) => Object.values(part));

/** Makes the no-break spaces visible in a failure: ~ is full, _ is thin. */
const visible = (text: string) => text.replace(/\u00A0/g, "~").replace(/\u202F/g, "_");

describe("French text of the interface", () => {
  it("is written with typographic apostrophes, and without em dashes or double spaces", () => {
    expect(written.filter((text) => /['—]| {2}|\.\.\./.test(text))).toEqual([]);
  });

  it("never lets a line start with a punctuation mark", () => {
    expect(Object.values(FR).filter((text) => / [;:!?%»]|« /.test(text))).toEqual([]);
  });

  it("shows the texts about a slow model with their no-break spaces", () => {
    const shown = (text: string, seconds = 0) => visible(t(text, { seconds }, "fr"));
    expect(shown("Recommendations: during a race, the computed answers, because no measured model had at least 95% of its first words within 6 s and at least 80% of good answers. For the debrief after the ride, Grok 4.7, with 97% of good answers from the script on in-race questions: its wait does not matter after the ride. You can still choose any model.")).toBe(
      "Recommandations~: en course, les réponses calculées, car aucun modèle mesuré n’a eu au moins 95_% de ses premiers mots en moins de 6~s et au moins 80_% de bonnes réponses. Pour le débrief après la sortie, Grok 4.7, avec 97_% de bonnes réponses du script sur des questions de course~: son attente ne compte pas après la sortie. Tu peux quand même choisir n’importe quel modèle.",
    );
    expect(shown("The model is thinking… This can take up to {seconds} s.", 45)).toBe("Le modèle réfléchit… Cela peut prendre jusqu’à 45~s.");
    expect(shown("No answer after {seconds} s. Try again or choose another model.", 6)).toBe("Pas de réponse après 6~s. Réessaie ou choisis un autre modèle.");
  });

  it("uses the words of cyclists, and one word for one thing", () => {
    const avoided: [wrong: RegExp, right: string][] = [
      [/\bsaut(?:e|er)\b/i, "faire la jonction (« sauter » is being dropped)"],
      [/\bcram(?:e|é|er|és)(?!\p{L})/iu, "exploser, défaillance"],
      [/\bdraft\b/i, "aspiration"],
      [/\bhome trainers?\b/i, "home-trainer"],
      [/\bcelui devant\b/i, "celui de devant"],
      [/\bcoureurs autour(?! de moi)/i, "coureurs proches"],
      [/(?<!\{)\brpm\b/i, "tr/min"],
      [/(?<=\p{L} )Réglages(?! Système)/u, "les réglages, in lower case"],
    ];
    const found = written.flatMap((text) => avoided.filter(([wrong]) => wrong.test(text)).map(([, right]) => `${text} → ${right}`));
    expect(found).toEqual([]);
  });
});

describe("frenchSpaces", () => {
  it.each([
    ["+80 W pendant 2 min ?", "+80~W pendant 2~min_?"],
    ["Oui : tiens 250 W, il te reste 80 % !", "Oui~: tiens 250~W, il te reste 80_%_!"],
    ["Essaie « Attaquer ? » ; puis attends.", "Essaie «~Attaquer_?~»_; puis attends."],
    ["{km} km à {pct} %", "{km}~km à {pct}_%"],
    ["Prêt\u00A0?", "Prêt_?"],
    ["3,2 W/kg, 90 tr/min, 38 km/h", "3,2~W/kg, 90~tr/min, 38~km/h"],
    // A count and a word may part, and the "s" of "s’est" is no second.
    ["{n} sorties", "{n} sorties"],
    ["La course du {date} s’est arrêtée.", "La course du {date} s’est arrêtée."],
    ["https://127.0.0.1:1080 à 12:30", "https://127.0.0.1:1080 à 12:30"],
  ])("%s", (typed, shown) => {
    expect(visible(frenchSpaces(typed))).toBe(shown);
    expect(frenchSpaces(frenchSpaces(typed))).toBe(frenchSpaces(typed));
  });

  it("leaves an English sentence alone", () => {
    expect(typeset("Yes: 80 W for 2 min?", "en")).toBe("Yes: 80 W for 2 min?");
    expect(visible(typeset("Oui : 80 W", "fr"))).toBe("Oui~: 80~W");
  });
});
