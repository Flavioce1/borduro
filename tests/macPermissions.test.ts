import fs from "node:fs";
import { describe, expect, it } from "vitest";

/** What macOS shows when Borduro asks for a permission: English in the packaging, French in the folder macOS reads. */

/** Git on Windows may end the lines with \r\n. */
const read = (file: string) => fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const packaging = read("electron-builder.yml");
const english = new Map([...packaging.matchAll(/^ +(NS\w+UsageDescription): (.+)$/gm)].map(([, key, text]) => [key, text]));
const french = new Map([...read("build/fr.lproj/InfoPlist.strings").matchAll(/^"(\w+)" = "([^"\\]+)";$/gm)].map(([, key, text]) => [key, text]));

describe("macOS permission requests", () => {
  it("give the same reasons in French as in English", () => {
    expect(english.size).toBeGreaterThan(0);
    expect([...french.keys()].sort()).toEqual([...english.keys()].sort());
  });

  it("are packaged where macOS looks for them, in a language the app keeps", () => {
    expect(packaging).toContain("- from: build/fr.lproj/InfoPlist.strings\n      to: fr.lproj/InfoPlist.strings\n");
    expect(packaging).toMatch(/^electronLanguages:\n(?: +- \w+\n)* +- fr$/m);
  });

  it("are written with typographic apostrophes, and without em dashes", () => {
    expect([...french.values()].filter((text) => /['—]/.test(text ?? ""))).toEqual([]);
  });
});
