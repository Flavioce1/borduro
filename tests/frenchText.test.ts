import { describe, expect, it } from "vitest";
import { typeset } from "../app/shared/i18n";
import { FR, FR_PARTS } from "../app/shared/i18n/fr";
import { frenchSpaces } from "../app/shared/i18n/typography";

const written = Object.values(FR_PARTS).flatMap((part) => Object.values(part));

/** Makes the no-break spaces visible in a failure: ~ is full, _ is thin. */
const visible = (text: string) => text.replace(/\u00A0/g, "~").replace(/\u202F/g, "_");

describe("French text of the interface", () => {
  it("is written with typographic apostrophes, and without em dashes or double spaces", () => {
    expect(written.filter((text) => /['—]| {2}|\.\.\./.test(text))).toEqual([]);
  });

  it("is written with ordinary spaces: the no-break ones are added by the code", () => {
    expect(written.filter((text) => /[\u00A0\u202F]/.test(text)).map(visible)).toEqual([]);
    expect(Object.values(FR).filter((text) => / [;:!?%»]|« /.test(text))).toEqual([]);
  });
});

describe("frenchSpaces", () => {
  it.each([
    ["+80 W pendant 2 min ?", "+80~W pendant 2~min_?"],
    ["Oui : tiens 250 W, il te reste 80 % !", "Oui~: tiens 250~W, il te reste 80_%_!"],
    ["Essaie « Attaquer ? » ; puis attends.", "Essaie «~Attaquer_?~»_; puis attends."],
    ["{km} km à {pct} %", "{km}~km à {pct}_%"],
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
