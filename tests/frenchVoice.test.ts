import { describe, expect, it } from "vitest";
import { respellFrench } from "../src/coach/frenchVoice";
import { integerWords, spellNumbers } from "../src/coach/numberWords";
import { toSpokenText } from "../src/coach/spoken";

const sent = (text: string) => respellFrench(spellNumbers(toSpokenText(text, "fr"), "fr"));

describe("French spelled for the ear of Supertonic", () => {
  it("writes the t of watts, and leaves out the letters that are not said", () => {
    expect(sent("Tiens 266 W, 3,4 W/kg.")).toBe("Tiens deux cent soissante-si watte, trois virgule quatre watte par kilo.");
    expect(sent("Partiel : 390 W pendant 10 min.")).toBe("parciel : trois cent quatre-vint-di watte pendant di minutes.");
    expect(sent("Non : 420 W vident ta réserve en 6 min 17 s.")).toBe("Non : quatre cent vint watte vide ta réserve en si minutes dissept secondes.");
    expect(sent("Garde du jus pour le sprint, à 178 W.")).toBe("Garde du jus pour le sprinte, à cent soissante-diz-huit watte.");
  });

  it("keeps the t of vingt only where French says it", () => {
    expect(sent("25 %, 21 s, 20 heures")).toBe("vinte-cinq pour cent, vinte et une secondes, vinte heures");
    expect(sent("20 %, 80 %, 81 W, 95 W, 120")).toBe("vint pour cent, quatre-vint pour cent, quatre-vint-un watte, quatre-vint-quinze watte, cent vint");
  });

  it("says dix and six in full before a vowel, a pause or the end", () => {
    expect(sent("Zone 6, dans 10 heures, puis 6.")).toBe("Zone six, dans dix heures, puis six.");
  });

  it("never gives two numbers the same spelling", () => {
    const spellings = Array.from({ length: 2000 }, (_, n) => respellFrench(integerWords(n, "fr")));
    expect(new Set(spellings).size).toBe(spellings.length);
  });
});
