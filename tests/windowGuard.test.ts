import { describe, expect, it } from "vitest";
import type { Session, WebContents } from "electron";
import { guardWindow, isAppPage } from "../app/main/windowGuard";

describe("pages the window may show", () => {
  it("accepts the packaged page only, among local files", () => {
    const app = "file:///Applications/Borduro.app/Contents/Resources/app.asar/out/renderer/index.html";
    expect(isAppPage(app, app)).toBe(true);
    expect(isAppPage(`${app}#race`, app)).toBe(true);
    expect(isAppPage("file:///Users/rider/Downloads/page.html", app)).toBe(false);
    expect(isAppPage("https://example.com/", app)).toBe(false);
    expect(isAppPage("about:blank", app)).toBe(false);
    expect(isAppPage("not a url", app)).toBe(false);
  });

  it("accepts the development server and nothing else on the network", () => {
    const dev = "http://localhost:5173";
    expect(isAppPage("http://localhost:5173/?t=1", dev)).toBe(true);
    expect(isAppPage("http://localhost:5174/", dev)).toBe(false);
    expect(isAppPage("https://localhost:5173/", dev)).toBe(false);
  });
});

describe("the microphone", () => {
  const appUrl = "file:///C:/Borduro/index.html";
  /** Asks for a permission as the page would; `microphone` is what the system says about it. */
  function guarded(microphone: () => Promise<boolean>, page = appUrl) {
    let ask: Parameters<Session["setPermissionRequestHandler"]>[0] = null;
    const session = { setPermissionRequestHandler: (handler: typeof ask) => (ask = handler), setPermissionCheckHandler: () => undefined };
    const contents = { on: () => undefined, getURL: () => page } as unknown as WebContents;
    guardWindow(contents, session as unknown as Session, appUrl, microphone);
    return (permission: string, mediaTypes?: string[]) =>
      new Promise<boolean>((answer) => ask!(contents, permission as "media", answer, { requestingUrl: page, isMainFrame: true, mediaTypes } as never));
  }

  it("turned off in the privacy settings of Windows is refused at once, and the screen capture is not", async () => {
    let allowed = false;
    const granted = guarded(async () => allowed);
    expect(await granted("media", ["audio"])).toBe(false);
    expect(await granted("media", ["video"])).toBe(true);
    expect(await granted("media", [])).toBe(true);
    expect(await granted("notifications")).toBe(true);
    allowed = true;
    expect(await granted("media", ["audio"])).toBe(true);
  });

  it("does not open before the rider has answered the question of macOS", async () => {
    let answer: (allowed: boolean) => void = () => undefined;
    const opened = guarded(() => new Promise((resolve) => (answer = resolve)))("media", ["audio"]);
    expect(await Promise.race([opened, Promise.resolve("waiting")])).toBe("waiting");
    answer(true);
    expect(await opened).toBe(true);
  });

  it("is never asked of the system for another page", async () => {
    let asked = 0;
    const granted = guarded(async () => ++asked > 0, "https://example.com/");
    expect(await granted("media", ["audio"])).toBe(false);
    expect(asked).toBe(0);
  });
});
