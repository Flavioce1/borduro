import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GameIcons, type GameIconsDeps } from "../app/main/gameIcons";
import { macAppIcon } from "../app/main/macAppIcon";
import type { GameIconUrls } from "../app/shared/screen";

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "icons-")); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const url = (text: string) => `data:image/png;base64,${Buffer.from(text).toString("base64")}`;

function setup(over: Partial<GameIconsDeps> = {}) {
  const asked: string[] = [];
  const sent: GameIconUrls[] = [];
  const icons = new GameIcons({
    dir: path.join(root, "icons"),
    platform: "darwin",
    appDirs: [path.join(root, "Applications")],
    iconOf: async (file) => { asked.push(file); return Buffer.from(path.basename(file)); },
    pathOf: async () => undefined,
    onChange: (urls) => sent.push(urls),
    ...over,
  });
  return { icons, asked, sent };
}

describe("icons of the installed games", () => {
  it("takes the icon of the running app, once, and keeps it for the next start", async () => {
    const { icons, asked, sent } = setup();
    const running = ["/sbin/launchd", "/Applications/MyWhoosh.app/Contents/MacOS/MyWhoosh"];
    await icons.see(running);
    await icons.see(running);
    expect(asked).toEqual(["/Applications/MyWhoosh.app"]);
    expect(sent).toEqual([{ mywhoosh: url("MyWhoosh.app") }]);

    const later = setup();
    await later.icons.load();
    expect(later.icons.urls).toEqual({ mywhoosh: url("MyWhoosh.app") });
    expect(later.asked).toEqual([]);
  });

  it("finds an app installed on a Mac before it runs", async () => {
    fs.mkdirSync(path.join(root, "Applications", "ROUVY.app"), { recursive: true });
    const { icons } = setup();
    await icons.load();
    expect(icons.urls).toEqual({ rouvy: url("ROUVY.app") });
  });

  it("asks Windows where the program is", async () => {
    const { icons, asked } = setup({ platform: "win32", pathOf: async (name) => `C:\\Games\\${name}` });
    await icons.see(["ROUVY.exe"]);
    expect(asked).toEqual(["C:\\Games\\ROUVY.exe"]);
  });

  it("shows nothing, and does not insist, when the system gives no icon", async () => {
    let asks = 0;
    const { icons } = setup({ iconOf: async () => { asks++; throw new Error("no icon"); } });
    await icons.see(["/opt/rouvy"]);
    await icons.see(["/opt/rouvy"]);
    expect(asks).toBe(1);
    expect(icons.urls).toEqual({});
  });
});

describe.runIf(process.platform === "darwin")("icons given by macOS", () => {
  it("gives each app its own icon, not the blank one every app shares", async () => {
    const blank = path.join(root, "Blank.app");
    fs.mkdirSync(blank);
    const [chess, calculator, none] = await Promise.all(["/System/Applications/Chess.app", "/System/Applications/Calculator.app", blank].map(macAppIcon));
    expect(chess!.readUInt32BE(16)).toBe(64);
    // A picture where nothing was drawn takes 233 bytes.
    for (const icon of [chess, calculator, none]) expect(icon!.length).toBeGreaterThan(500);
    expect(chess!.equals(calculator!)).toBe(false);
    expect(chess!.equals(none!)).toBe(false);
  }, 30_000);
});
