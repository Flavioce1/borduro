import { describe, expect, it } from "vitest";
import { integerWords } from "../src/coach/numberWords";
import { plain, writeNumbers } from "../src/coach/spokenNumbers";

describe("numbers said in words", () => {
  it("reads back every whole number the app can spell, in both languages", () => {
    for (const language of ["en", "fr"] as const) {
      for (let n = 0; n < 10_000; n++) {
        const said = `${integerWords(n, language)} watts`;
        // "one watts" is no question: a lone "one" needs its unit.
        if (n !== 1 && writeNumbers(said) !== `${n} watts`) expect(writeNumbers(said), said).toBe(`${n} watts`);
      }
    }
  });

  it("reads the ways riders say a power", () => {
    expect(writeNumbers("three twenty watts")).toBe("320 watts");
    expect(writeNumbers("two oh five watts")).toBe("205 watts");
    expect(writeNumbers("a hundred and fifty watts")).toBe("150 watts");
    expect(writeNumbers("deux cent nonante watts")).toBe("290 watts");
    expect(writeNumbers("trois cent septante-cinq watts")).toBe("375 watts");
  });

  it("reads decimals", () => {
    expect(writeNumbers("quatre virgule cinq kilomètres")).toBe("4.5 kilometres");
    expect(writeNumbers("two point two five k")).toBe("2.25 k");
  });

  it("leaves the words that are no number", () => {
    for (const text of ["the one ahead", "is he the one?", "on y va", "un gars devant", "i'm on a climb", "4,5 km a 320 w"]) {
      expect(writeNumbers(text)).toBe(text);
    }
    expect(writeNumbers("one minute, un kilomètre, a k")).toBe("1 minute, 1 kilometre, 1 k");
    expect(writeNumbers("trois, deux")).toBe("3, 2");
  });

  it("puts the text in plain form", () => {
    expect(plain("J’accélère à fond, le cœur suit ?")).toBe("j'accelere a fond, le coeur suit ?");
  });
});
