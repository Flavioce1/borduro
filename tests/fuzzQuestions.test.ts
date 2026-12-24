import { describe, expect, it } from "vitest";
import type { Language } from "../src/coach/language";
import { spellNumbers } from "../src/coach/numberWords";
import { parseQuestion, type ParsedQuestion } from "../src/coach/questions";
import { forSeeds, type Random } from "./fixtures/random";

/** What was asked, whatever the way it is written: nothing the question does not say may be read. */
type Asked = Pick<ParsedQuestion, "targetPower" | "deltaPower" | "durationS" | "remainingKm">;

/** A figure as the speech recognizer or the rider writes it: in digits, or in words. */
const write = (r: Random, text: string, language: Language) => (r.chance(0.4) ? spellNumbers(text, language) : text);

const watts = (r: Random, value: number, language: Language) => {
  const unit = r.pick(language === "fr" ? ["W", " W", " w", " watts"] : ["W", " W", " watts"]);
  if (unit === "W") return `${value}W`;
  const grouped = value >= 1000 ? `${Math.floor(value / 1000)}${language === "fr" ? r.pick([" ", "\u202f", "\u00a0"]) : ","}${String(value % 1000).padStart(3, "0")}` : String(value);
  return r.chance(0.3) ? `${grouped}${unit}` : write(r, `${value}${unit}`, language);
};

function duration(r: Random, language: Language): { text: string; durationS: number } {
  const fr = language === "fr";
  const min = r.int(1, 90);
  const s = r.int(2, 59);
  return r.pick([
    () => ({ text: write(r, `${min} ${r.pick(["min", "minutes"])}`, language), durationS: min * 60 }),
    () => ({ text: write(r, `${s} ${fr ? "secondes" : "seconds"}`, language), durationS: s }),
    () => ({ text: `${min}:${String(s).padStart(2, "0")}`, durationS: min * 60 + s }),
    () => ({ text: write(r, `${min} minutes ${s}`, language), durationS: min * 60 + s }),
    () => ({ text: write(r, fr ? "1 heure" : "1 hour", language), durationS: 3600 }),
  ])();
}

function distance(r: Random, language: Language): { text: string; remainingKm: number } {
  const km = r.int(2, 60);
  const tenths = r.int(1, 9);
  const m = r.int(1, 19) * 50 + 50;
  const mark = language === "fr" ? "," : ".";
  return r.pick([
    () => ({ text: write(r, `${km} km`, language), remainingKm: km }),
    () => ({ text: write(r, `${km}${mark}${tenths} km`, language), remainingKm: km + tenths / 10 }),
    () => ({ text: write(r, `${m} ${language === "fr" ? "mètres" : "meters"}`, language), remainingKm: m / 1000 }),
  ])();
}

function question(r: Random): { text: string; asked: Asked } {
  const language = r.pick(["en", "fr"] as const);
  const fr = language === "fr";
  const w = r.pick([r.int(50, 99), r.int(100, 999), r.int(1000, 1500)]);
  const power = watts(r, w, language);
  const delta = r.int(10, 200);
  const more = watts(r, delta, language);
  const { text: time, durationS } = duration(r, language);
  const { text: far, remainingKm } = distance(r, language);
  return r.pick<{ text: string; asked: Asked }>([
    { text: fr ? `je peux attaquer à ${power} ?` : `can I attack at ${power}?`, asked: { targetPower: w } },
    { text: fr ? `je peux tenir ${power} pendant ${time} ?` : `can I hold ${power} for ${time}?`, asked: { targetPower: w, durationS } },
    { text: fr ? `${more} de plus pendant ${time} ?` : `${more} more for ${time}?`, asked: { deltaPower: delta, durationS } },
    { text: fr ? `${more} de moins, ça change quoi ?` : `what if I do ${more} less?`, asked: { deltaPower: -delta } },
    { text: fr ? `il reste ${far}, je peux attaquer ?` : `${far} to go, can I attack?`, asked: { remainingKm } },
    { text: fr ? `il reste ${far}, je peux tenir ${power} ?` : `${far} to go, can I hold ${power}?`, asked: { remainingKm, targetPower: w } },
    { text: fr ? `je suis à ${power}, je peux attaquer ?` : `I'm at ${power}, can I attack?`, asked: {} },
    { text: fr ? `je tiens ${time} comme ça ?` : `can I hold this for ${time}?`, asked: { durationS } },
  ]);
}

const FIGURES = ["targetPower", "deltaPower", "durationS", "remainingKm"] as const;

describe("the figures of a question", () => {
  it("are read as asked, in digits or in words, and nothing the question does not ask", async () => {
    await forSeeds(3000, (r) => {
      const { text, asked } = question(r);
      const read = parseQuestion(text);
      expect(Object.fromEntries(FIGURES.filter((key) => read[key] !== undefined).map((key) => [key, read[key]])), text).toEqual(asked);
    });
  });

  it("stay usable when the question is misheard or cut", async () => {
    await forSeeds(1500, (r) => {
      const text = r.chance(0.2) ? r.text(80) : r.damageText(question(r).text);
      const read = parseQuestion(text);
      for (const key of FIGURES) if (read[key] !== undefined) expect(Number.isFinite(read[key]), `${key} of ${text}`).toBe(true);
      for (const key of ["targetPower", "durationS", "remainingKm"] as const) expect(read[key] ?? 1, `${key} of ${text}`).toBeGreaterThanOrEqual(0);
    });
  });
});
