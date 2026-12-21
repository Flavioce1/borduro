import { describe, expect, it } from "vitest";
import { isAppPage } from "../app/main/windowGuard";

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
