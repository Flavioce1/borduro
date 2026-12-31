import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { eraseIfRequested, requestErase, RIDER_DATA } from "../app/main/erase";
import { SettingsStore } from "../app/main/settingsStore";

let root: string;
let userData: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "borduro-erase-"));
  userData = path.join(root, "Borduro");
  await fill(userData);
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

async function fill(dir: string) {
  for (const name of [...RIDER_DATA, "voices", "models", "Preferences"]) {
    if (name.endsWith(".json") || name === "Preferences") {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, name), "{}");
    } else {
      await fs.mkdir(path.join(dir, name, "deep"), { recursive: true });
      await fs.writeFile(path.join(dir, name, "deep", "file"), "x");
    }
  }
}

it("erases nothing unless the last session asked for it", async () => {
  expect(await eraseIfRequested(userData)).toBeUndefined();
  expect(await fs.readdir(userData)).toHaveLength(RIDER_DATA.length + 3);
});

it("erases the rider's data, once, and leaves the downloaded models", async () => {
  // What a save cut short leaves behind can hold keys.
  await fs.writeFile(path.join(userData, "settings.json.0a1b2c3d-0000-4000-8000-0123456789ab.tmp"), "key");
  await requestErase(userData);
  expect(await eraseIfRequested(userData)).toEqual([]);
  expect((await fs.readdir(userData)).sort()).toEqual(["Preferences", "models", "voices"]);
  await fs.writeFile(path.join(userData, "settings.json"), "{}");
  expect(await eraseIfRequested(userData)).toBeUndefined();
  expect(await fs.readdir(userData)).toContain("settings.json");
});

it("also erases the screen-reader model left by earlier versions", async () => {
  const folder = path.join(userData, "screen-reader");
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, "model.onnx"), "model");
  await requestErase(userData);
  expect(await eraseIfRequested(userData)).toEqual([]);
  expect(await fs.readdir(userData)).not.toContain("screen-reader");
});

it.each(["anthropicKey", "grokKey", "openaiKey"])("also erases the unreadable settings kept aside, which can hold a key: %s", async (key) => {
  const file = path.join(userData, "settings.json");
  await fs.writeFile(file, `{ "${key}": "sk-typed-by-hand", }`);
  const store = await SettingsStore.load(file);
  store.update({ weightKg: 70 });
  await store.flush();
  const holdsKey = async () => {
    const names = await fs.readdir(userData, { recursive: true, withFileTypes: true });
    const texts = await Promise.all(names.filter((e) => e.isFile()).map((e) => fs.readFile(path.join(e.parentPath, e.name), "utf8")));
    return texts.some((text) => text.includes("sk-typed-by-hand"));
  };
  expect(await holdsKey()).toBe(true);
  await requestErase(userData);
  expect(await eraseIfRequested(userData)).toEqual([]);
  expect(await holdsKey()).toBe(false);
});

it("also erases what stayed in the folder of the app's former name, or it would come back", async () => {
  const legacy = path.join(root, "coach-course");
  await fill(legacy);
  await requestErase(userData);
  expect(await eraseIfRequested(userData, legacy)).toEqual([]);
  expect((await fs.readdir(legacy)).sort()).toEqual(["Preferences", "models", "voices"]);
});

it("removes a link without following it", async () => {
  const zwift = path.join(root, "Zwift");
  await fs.mkdir(zwift);
  await fs.writeFile(path.join(zwift, "ride.fit"), "ride");
  await fs.rm(path.join(userData, "courses"), { recursive: true });
  await fs.symlink(zwift, path.join(userData, "courses"), "junction");
  await fs.symlink(zwift, path.join(userData, "imported-fits", "deep", "link"), "junction");
  await requestErase(userData);
  expect(await eraseIfRequested(userData)).toEqual([]);
  expect(await fs.readdir(zwift)).toEqual(["ride.fit"]);
  expect((await fs.readdir(userData)).sort()).toEqual(["Preferences", "models", "voices"]);
});
