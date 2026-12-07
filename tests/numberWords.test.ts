import { describe, expect, it } from "vitest";
import { integerWords, spellNumbers } from "../src/coach/numberWords";

describe("integer words", () => {
  it("reads English numbers", () => {
    expect(integerWords(0, "en")).toBe("zero");
    expect(integerWords(21, "en")).toBe("twenty-one");
    expect(integerWords(340, "en")).toBe("three hundred forty");
    expect(integerWords(1999, "en")).toBe("one thousand nine hundred ninety-nine");
    expect(integerWords(2_500_000, "en")).toBe("two million five hundred thousand");
  });

  it("follows the French rules for et, quatre-vingts and cents", () => {
    expect(integerWords(21, "fr")).toBe("vingt et un");
    expect(integerWords(71, "fr")).toBe("soixante et onze");
    expect(integerWords(80, "fr")).toBe("quatre-vingts");
    expect(integerWords(81, "fr")).toBe("quatre-vingt-un");
    expect(integerWords(91, "fr")).toBe("quatre-vingt-onze");
    expect(integerWords(100, "fr")).toBe("cent");
    expect(integerWords(200, "fr")).toBe("deux cents");
    expect(integerWords(280, "fr")).toBe("deux cent quatre-vingts");
    expect(integerWords(1000, "fr")).toBe("mille");
    expect(integerWords(2000, "fr")).toBe("deux mille");
    expect(integerWords(21_000, "fr")).toBe("vingt et un mille");
    expect(integerWords(1_000_000, "fr")).toBe("un million");
    expect(integerWords(2_500_000, "fr")).toBe("deux millions cinq cent mille");
  });

  it("leaves huge numbers as digits", () => {
    expect(integerWords(1e12, "en")).toBe("1000000000000");
  });
});

describe("decimals", () => {
  it("reads the fraction digit by digit in English and as a number in French", () => {
    expect(spellNumbers("4.05", "en")).toBe("four point zero five");
    expect(spellNumbers("2,5", "fr")).toBe("deux virgule cinq");
    expect(spellNumbers("3,10", "fr")).toBe("trois virgule dix");
  });
});

describe("spelling numbers out for the neural voice", () => {
  it("spells integers, decimals and grouped thousands", () => {
    expect(spellNumbers("Hold 340 watts for 2.5 km, then 1,200 m.", "en")).toBe(
      "Hold three hundred forty watts for two point five km, then one thousand two hundred m.",
    );
    expect(spellNumbers("Tiens 340 watts sur 2,5 km, puis 1 200 m.", "fr")).toBe(
      "Tiens trois cent quarante watts sur deux virgule cinq km, puis mille deux cents m.",
    );
  });

  it("leaves numbers glued to letters alone", () => {
    expect(spellNumbers("Z2 and 5km", "en")).toBe("Z2 and 5km");
  });

  it("keeps a French list comma between numbers apart from a decimal comma", () => {
    expect(spellNumbers("3, 4 et 5", "fr")).toBe("trois, quatre et cinq");
  });
});
