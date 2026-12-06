import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defaultActivitiesDir } from "../app/main/platform";

const roots: string[] = [];
const tempRoot = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "borduro-platform-"));
  roots.push(root);
  return root;
};
const activities = (base: string) => path.join(base, "Zwift", "Activities");
const create = (dir: string) => fs.mkdirSync(dir, { recursive: true });

describe("Zwift rides folder", () => {
  afterEach(() => {
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  });

  it("uses Documents on macOS", () => {
    const root = tempRoot();
    const documents = path.join(root, "Documents");
    expect(defaultActivitiesDir(documents, { LOCALAPPDATA: path.join(root, "Local") }, "darwin")).toBe(activities(documents));
  });

  it("finds a recent Windows install in %LOCALAPPDATA%", () => {
    const root = tempRoot();
    const documents = path.join(root, "Documents");
    const local = path.join(root, "AppData", "Local");
    create(activities(local));
    expect(defaultActivitiesDir(documents, { LOCALAPPDATA: local }, "win32")).toBe(activities(local));
  });

  it("keeps an older Windows install in Documents or OneDrive", () => {
    const root = tempRoot();
    const documents = path.join(root, "Documents");
    const local = path.join(root, "AppData", "Local");
    const oneDrive = path.join(root, "OneDrive");
    create(activities(path.join(oneDrive, "Documents")));
    expect(defaultActivitiesDir(documents, { LOCALAPPDATA: local, OneDrive: oneDrive }, "win32")).toBe(activities(path.join(oneDrive, "Documents")));
    create(activities(documents));
    expect(defaultActivitiesDir(documents, { LOCALAPPDATA: local, OneDrive: oneDrive }, "win32")).toBe(activities(documents));
  });

  it("points a Windows machine without Zwift yet to the current default", () => {
    const root = tempRoot();
    const local = path.join(root, "AppData", "Local");
    expect(defaultActivitiesDir(path.join(root, "Documents"), { LOCALAPPDATA: local }, "win32")).toBe(activities(local));
  });
});
