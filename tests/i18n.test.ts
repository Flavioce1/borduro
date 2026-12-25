import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { languageFromLocale, setLanguage, t, tn } from "../app/shared/i18n";
import { FR, FR_PARTS } from "../app/shared/i18n/fr";

const ROOTS = ["app", "src"];
const SOURCE = /\.(ts|tsx)$/;

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourceFiles(full);
    return SOURCE.test(entry.name) ? [full] : [];
  });
}

/** String literals passed to t("…") and tn(n, "…", "…") anywhere in the code. */
function usedKeys(): Set<string> {
  const keys = new Set<string>();
  const literal = String.raw`"((?:[^"\\]|\\.)*)"`;
  const single = new RegExp(String.raw`\bt\(\s*${literal}`, "g");
  const plural = new RegExp(String.raw`\btn\(\s*[^,]+,\s*${literal}\s*,\s*${literal}`, "g");
  for (const file of ROOTS.flatMap(sourceFiles)) {
    const code = fs.readFileSync(file, "utf8");
    for (const m of code.matchAll(single)) keys.add(JSON.parse(`"${m[1]}"`));
    for (const m of code.matchAll(plural)) {
      keys.add(JSON.parse(`"${m[1]}"`));
      keys.add(JSON.parse(`"${m[2]}"`));
    }
  }
  return keys;
}

describe("i18n", () => {
  it("has a French translation for every string the code translates", () => {
    const missing = [...usedKeys()].filter((key) => !(key in FR));
    expect(missing).toEqual([]);
  });

  it("has no French entry that the code no longer uses", () => {
    const used = usedKeys();
    expect(Object.keys(FR).filter((key) => !used.has(key))).toEqual([]);
  });

  it("translates a key shared by two areas the same way", () => {
    const seen = new Map<string, string>();
    const conflicts: string[] = [];
    for (const part of Object.values(FR_PARTS)) {
      for (const [en, fr] of Object.entries(part)) {
        if (seen.has(en) && seen.get(en) !== fr) conflicts.push(en);
        seen.set(en, fr);
      }
    }
    expect(conflicts).toEqual([]);
  });

  it("keeps the same placeholders in both languages", () => {
    const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const mismatched = Object.entries(FR).filter(([en, fr]) => names(en).join() !== names(fr).join());
    expect(mismatched).toEqual([]);
  });

  it("translates, fills placeholders and falls back to English", () => {
    expect(t("Untranslated {thing}", { thing: "text" }, "fr")).toBe("Untranslated text");
    expect(t("{a} and {a}", { a: 1 }, "en")).toBe("1 and 1");
    expect(t("{km} km", { km: 7.5 }, "en")).toBe("7.5 km");
    expect(t("{km} km", { km: 7.5 }, "fr")).toBe("7,5 km");
  });

  it("uses each language's plural rules", () => {
    expect(tn(0, "{n} ride", "{n} rides", undefined, "en")).toBe("0 rides");
    expect(tn(1, "{n} ride", "{n} rides", undefined, "en")).toBe("1 ride");
    // In French, 0 takes the singular (the form is picked before translation).
    setLanguage("en");
    expect(tn(0, "{n} ride", "{n} rides", undefined, "fr")).toBe("0 sortie");
    expect(tn(2, "{n} ride", "{n} rides", undefined, "fr")).toBe("2 sorties");
  });

  it("reads the language from a system locale", () => {
    expect(languageFromLocale("fr-CA")).toBe("fr");
    expect(languageFromLocale("en-GB")).toBe("en");
    expect(languageFromLocale("de-DE")).toBe("en");
    expect(languageFromLocale(undefined)).toBe("en");
  });
});
