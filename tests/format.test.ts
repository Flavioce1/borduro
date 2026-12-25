import { afterEach, describe, expect, it } from "vitest";
import { fmtClock, fmtDecimal, fmtDuration, fmtField, fmtFixed, fmtInt, fmtKm, parsePositive } from "../app/renderer/src/format";
import { setLanguage } from "../app/shared/i18n";
import { countryAlpha2, countryFlag } from "../src/rivals/country";

afterEach(() => setLanguage("en"));

describe("numbers on screen", () => {
  it("follow the language, even when it changes while the app runs", () => {
    setLanguage("en");
    expect([fmtKm(12_400), fmtInt(1245.6), fmtDecimal(3.25), fmtFixed(8.45, 2)]).toEqual(["12.4", "1,246", "3.3", "8.45"]);
    setLanguage("fr");
    expect([fmtKm(12_400), fmtDecimal(3.25), fmtFixed(8.45, 2)]).toEqual(["12,4", "3,3", "8,45"]);
    // The French thousands separator is a narrow no-break space.
    expect(fmtInt(1245.6).replace(/\s/g, " ")).toBe("1 246");
  });

  it("round a duration before cutting it into minutes", () => {
    expect([8.2, 59.6, 75, 120].map(fmtDuration)).toEqual(["8 s", "1 min 0 s", "1 min 15 s", "2 min 0 s"]);
    expect([5, 65.9, 3600, 3725].map(fmtClock)).toEqual(["0:05", "1:05", "1:00:00", "1:02:05"]);
  });

  it("gives an hour or more in hours and minutes", () => {
    expect([3599, 3599.6, 3661, 14_850, 21_600].map(fmtDuration)).toEqual(["59 min 59 s", "1 h", "1 h 1 min", "4 h 7 min", "6 h"]);
  });
});

describe("a number typed by the rider", () => {
  it("accepts a decimal comma or point", () => {
    expect(parsePositive(" 42,5 ")).toBe(42.5);
    expect(parsePositive("42.5")).toBe(42.5);
  });
  it("comes back as it is typed in the language", () => {
    expect([fmtField(72.5), fmtField(1200), fmtField(72.5, "fr"), fmtField(1200, "fr")]).toEqual(["72.5", "1200", "72,5", "1200"]);
  });
  it.each(["", "0", "-3", "abc", "1,2,3", "Infinity"])("refuses %j", (text) => expect(parsePositive(text)).toBeUndefined());
});

describe("a rider's country", () => {
  it("is read from the game's number or from two letters", () => {
    expect(countryAlpha2(250)).toBe("FR");
    expect(countryAlpha2("250")).toBe("FR");
    expect(countryAlpha2(" fr ")).toBe("FR");
    expect(countryFlag("FR")).toBe("🇫🇷");
  });
  it("is left out when unknown", () => {
    for (const code of [undefined, 9999, Number.NaN, "France", ""]) expect(countryAlpha2(code)).toBeUndefined();
    expect(countryFlag(undefined)).toBe("");
    expect(countryFlag("fr1")).toBe("");
  });
});
