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

describe("the microphone turned off in the privacy settings of Windows", () => {
  it("is refused at once, and the screen capture is not", () => {
    const appUrl = "file:///C:/Borduro/index.html";
    let off = true;
    let ask: Parameters<Session["setPermissionRequestHandler"]>[0] = null;
    const session = { setPermissionRequestHandler: (handler: typeof ask) => (ask = handler), setPermissionCheckHandler: () => undefined };
    const contents = { on: () => undefined, getURL: () => appUrl } as unknown as WebContents;
    guardWindow(contents, session as unknown as Session, appUrl, () => off);
    const granted = (permission: string, mediaTypes?: string[]) => {
      let answer: boolean | undefined;
      ask!(contents, permission as "media", (value) => (answer = value), { requestingUrl: appUrl, isMainFrame: true, mediaTypes } as never);
      return answer;
    };
    expect(granted("media", ["audio"])).toBe(false);
    expect(granted("media", ["video"])).toBe(true);
    expect(granted("media", [])).toBe(true);
    expect(granted("notifications")).toBe(true);
    off = false;
    expect(granted("media", ["audio"])).toBe(true);
  });
});
