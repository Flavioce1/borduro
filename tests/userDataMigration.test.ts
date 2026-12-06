import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrateLegacyUserData } from "../app/main/userDataMigration";

let root: string;
let legacy: string;
let current: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "borduro-migration-"));
  legacy = path.join(root, "coach-course");
  current = path.join(root, "borduro");
  fs.mkdirSync(path.join(legacy, "courses"), { recursive: true });
  fs.writeFileSync(path.join(legacy, "settings.json"), '{"setupDone":true}');
  fs.writeFileSync(path.join(legacy, "courses", "race.json"), "{}");
  fs.writeFileSync(path.join(legacy, "Cookies"), "chromium");
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("migrateLegacyUserData", () => {
  it("moves the app data even though Electron already created the new folder", () => {
    fs.mkdirSync(path.join(current, "Cache"), { recursive: true }); // created by Electron at startup
    expect(migrateLegacyUserData(legacy, current)).toEqual(["settings.json", "courses"]);
    expect(fs.readFileSync(path.join(current, "settings.json"), "utf8")).toBe('{"setupDone":true}');
    expect(fs.existsSync(path.join(current, "courses", "race.json"))).toBe(true);
    // Chromium's own files are left behind: they are rebuilt on demand.
    expect(fs.existsSync(path.join(current, "Cookies"))).toBe(false);
  });

  it("never overwrites data that already exists under the new name", () => {
    fs.mkdirSync(current);
    fs.writeFileSync(path.join(current, "settings.json"), '{"setupDone":false}');
    expect(migrateLegacyUserData(legacy, current)).toEqual(["courses"]);
    expect(fs.readFileSync(path.join(current, "settings.json"), "utf8")).toBe('{"setupDone":false}');
  });

  it("does nothing without a legacy folder or when both names are the same", () => {
    expect(migrateLegacyUserData(path.join(root, "missing"), current)).toEqual([]);
    expect(migrateLegacyUserData(legacy, legacy)).toEqual([]);
  });
});
