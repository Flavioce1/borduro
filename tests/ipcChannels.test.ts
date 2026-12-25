import fs from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The page and the main process talk through named channels, which the type checker does not compare: a typo on one
 * side is only found when a rider clicks. This reads both sides and checks that each name has its counterpart.
 */

const preload = fs.readFileSync("app/preload/index.ts", "utf8");
const main = fs.readFileSync("app/main/index.ts", "utf8");

const names = (source: string, pattern: RegExp) => [...new Set([...source.matchAll(pattern)].map((m) => m[1]!))].sort();

const invoked = names(preload, /ipcRenderer\.invoke\("([^"]+)"/g);
const sent = names(preload, /ipcRenderer\.send(?:Sync)?\("([^"]+)"/g);
const listened = names(preload, /\blisten(?:<[^(]*>)?\("([^"]+)"/g);

describe("channels between the page and the main process", () => {
  it("finds the channels it compares", () => {
    expect(invoked.length).toBeGreaterThan(30);
    expect(sent.length).toBeGreaterThan(10);
    expect(listened.length).toBeGreaterThan(10);
  });

  it("answers every request, and nothing more", () => {
    expect(names(main, /ipcMain\.handle\("([^"]+)"/g)).toEqual(invoked);
  });

  it("receives every message, and nothing more", () => {
    expect(names(main, /ipcMain\.on\("([^"]+)"/g)).toEqual(sent);
  });

  it("sends every event the page listens to", () => {
    expect(listened.filter((channel) => !main.includes(`"${channel}"`))).toEqual([]);
  });
});
