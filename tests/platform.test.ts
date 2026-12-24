import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { zwiftFolders } from "../app/main/platform";

const roots: string[] = [];
const tempRoot = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "borduro-platform-"));
  roots.push(root);
  return root;
};
const activities = (base: string) => path.join(base, "Zwift", "Activities");
const create = (dir: string) => fs.mkdirSync(dir, { recursive: true });

/** Writes the game's log next to these rides, as last changed `minutesAgo`. */
const writeLog = (dir: string, minutesAgo: number) => {
  const logs = path.join(path.dirname(dir), "Logs");
  create(logs);
  fs.writeFileSync(path.join(logs, "Log.txt"), "log");
  const at = Date.now() / 1000 - minutesAgo * 60;
  fs.utimesSync(path.join(logs, "Log.txt"), at, at);
};

describe("Zwift rides folders", () => {
  afterEach(() => {
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  });

  /** A Windows account whose name has an accent. */
  const account = () => {
    const root = path.join(tempRoot(), "Éloïse");
    const [local, documents, oneDrive] = [path.join(root, "AppData", "Local"), path.join(root, "Documents"), path.join(root, "OneDrive")];
    const env = { LOCALAPPDATA: local, OneDrive: oneDrive, OneDriveConsumer: oneDrive };
    return { env, documents, local: activities(local), inDocuments: activities(documents), inOneDrive: activities(path.join(oneDrive, "Documents")) };
  };

  it("uses Documents on macOS", () => {
    const { env, documents, local, inDocuments } = account();
    create(local);
    expect(zwiftFolders(documents, env, "darwin")).toEqual({ live: inDocuments, earlier: [] });
  });

  it("finds a recent Windows install in %LOCALAPPDATA%, and the rides the game left behind", () => {
    const { env, documents, local, inDocuments, inOneDrive } = account();
    create(local);
    expect(zwiftFolders(documents, env, "win32")).toEqual({ live: local, earlier: [] });
    create(inDocuments);
    create(inOneDrive);
    expect(zwiftFolders(documents, env, "win32")).toEqual({ live: local, earlier: [inDocuments, inOneDrive] });
  });

  it("keeps an older Windows install in Documents or OneDrive", () => {
    const { env, documents, inDocuments, inOneDrive } = account();
    create(inOneDrive);
    expect(zwiftFolders(documents, env, "win32")).toEqual({ live: inOneDrive, earlier: [] });
    create(inDocuments);
    expect(zwiftFolders(documents, env, "win32")).toEqual({ live: inDocuments, earlier: [inOneDrive] });
  });

  it("follows the game by its log when several folders exist", () => {
    const { env, documents, local, inDocuments } = account();
    create(local);
    create(inDocuments);
    writeLog(inDocuments, 5);
    writeLog(local, 60 * 24 * 30);
    expect(zwiftFolders(documents, env, "win32")).toEqual({ live: inDocuments, earlier: [local] });
    writeLog(local, 1);
    expect(zwiftFolders(documents, env, "win32")).toEqual({ live: local, earlier: [inDocuments] });
  });

  it("follows the game to its new folder before the first ride there", () => {
    const { env, documents, local, inDocuments } = account();
    create(inDocuments);
    writeLog(inDocuments, 60);
    writeLog(local, 1);
    expect(fs.existsSync(local)).toBe(false);
    expect(zwiftFolders(documents, env, "win32")).toEqual({ live: local, earlier: [inDocuments] });
  });

  it("counts Documents redirected to OneDrive once", () => {
    const { env, inOneDrive } = account();
    create(inOneDrive);
    expect(zwiftFolders(path.join(env.OneDrive, "Documents"), env, "win32")).toEqual({ live: inOneDrive, earlier: [] });
  });

  it("points a Windows machine without Zwift yet to the current default", () => {
    const { env, documents, local } = account();
    expect(zwiftFolders(documents, env, "win32")).toEqual({ live: local, earlier: [] });
  });
});
