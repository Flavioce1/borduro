import { describe, expect, it } from "vitest";
import { figuresIn } from "../src/coach/figures";
import { integerWords } from "../src/coach/numberWords";

/** "320 W", "90 s", or the bare number. */
const read = (text: string) => figuresIn(text).map((f) => (f.unit ? `${Math.round(f.value * 1000) / 1000} ${f.unit}` : String(f.value)));

describe("figuresIn", () => {
  it("reads back every number the voice spells out, in both languages", () => {
    for (const language of ["en", "fr"] as const) {
      for (let n = 2; n <= 2100; n++) {
        expect(read(`${integerWords(n, language)} watts`), `${language} ${n}: ${integerWords(n, language)}`).toEqual([`${n} W`]);
      }
    }
  });

  it.each([
    ["Hold 320 W, or 3.6 W/kg.", ["320 W", "3.6 W/kg"]],
    ["three hundred twenty watts", ["320 W"]],
    ["three twenty watts, then two sixty-five", ["320 W", "265"]],
    ["three oh five watts", ["305 W"]],
    ["a hundred and ten beats per minute", ["110 bpm"]],
    ["four point seven watts per kilo", ["4.7 W/kg"]],
    ["six virgule cinq kilomètres", ["6.5 km"]],
    ["quatre virgule vingt-cinq watts par kilo", ["4.25 W/kg"]],
    ["You have 1,200 metres to go.", ["1.2 km"]],
    ["réserve à 70 %", ["70 %"]],
    ["quarante kilomètres-heure et 92 tours par minute", ["40 km/h", "92 rpm"]],
    ["your 20-minute best", ["1200 s"]],
    ["stay in zone two, not Z4", ["2 zone", "4 zone"]],
    ["a one and a half kilometer climb, then six kilomètres et demi", ["1.5 km", "6.5 km"]],
  ])("reads the unit: %s", (text, expected) => expect(read(text)).toEqual(expected));

  it.each([
    ["3 min 20 s", 200],
    ["1h30", 5400],
    ["1:30", 90],
    ["a minute and a half", 90],
    ["about 2 and a half minutes", 150],
    ["an hour and three quarters", 6300],
    ["an hour and a quarter", 4500],
    ["an hour and ten minutes", 4200],
    ["half an hour", 1800],
    ["trois minutes et demie", 210],
    ["une minute trente", 90],
    ["une heure et quart", 4500],
    ["un quart d'heure", 900],
    ["une demi-heure", 1800],
    ["une vingtaine de minutes", 1200],
  ])("reads one duration: %s", (text, seconds) => expect(read(text)).toEqual([`${seconds} s`]));

  it("gives both ends of a range their unit", () => {
    expect(read("143 to 195 W")).toEqual(["143 W", "195 W"]);
    expect(read("entre cent quarante-trois et 195 watts")).toEqual(["143 W", "195 W"]);
    expect(read("between two hundred and two hundred and seventy-two watts")).toEqual(["200 W", "272 W"]);
    expect(read("one hundred and two thousand watts")).toEqual(["102000 W"]);
    expect(read("two or three minutes")).toEqual(["120 s", "180 s"]);
    expect(read("since minutes 5 to 10")).toEqual(["300 s", "600 s"]);
  });

  it("keeps separate figures apart", () => {
    expect(read("5 s 950 W, 1 min 480 W")).toEqual(["5 s", "950 W", "60 s", "480 W"]);
    expect(read("for three minutes 320 is fine")).toEqual(["180 s", "320"]);
  });

  it("leaves out articles, rates, ranks and idioms", () => {
    expect(read("Give it a second, not one watt more on the 2nd climb.")).toEqual([]);
    expect(read("Your reserve falls 1 point a minute.")).toEqual(["1 %"]);
    expect(read("a calm effort, un effort régulier")).toEqual([]);
  });
});
