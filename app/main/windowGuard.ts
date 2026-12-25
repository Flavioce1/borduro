import type { MediaAccessPermissionRequest, Session, WebContents } from "electron";

/**
 * Keeps the app's window on the app's own page. The page talks to the main process (settings, files, tokens), so no
 * other page may ever take its place, and none gets the microphone or the sensors.
 */

/** True for the app's page itself, whatever its hash or query. */
export function isAppPage(url: string, appUrl: string): boolean {
  try {
    const target = new URL(url);
    const app = new URL(appUrl);
    if (target.protocol !== app.protocol || target.host !== app.host) return false;
    // A development server serves one page at its root; every local file has the same origin, so its path counts.
    return app.protocol !== "file:" || target.pathname === app.pathname;
  } catch {
    return false;
  }
}

/** `microphoneOff`: the system's privacy settings keep Borduro from the microphone. */
export function guardWindow(contents: WebContents, session: Session, appUrl: string, microphoneOff: () => boolean = () => false): void {
  const stay = (event: { preventDefault(): void; url: string }) => {
    if (!isAppPage(event.url, appUrl)) event.preventDefault();
  };
  contents.on("will-frame-navigate", stay);
  contents.on("will-redirect", stay);
  contents.on("will-attach-webview", (event) => event.preventDefault());
  session.setPermissionRequestHandler((requester, permission, callback, details) => {
    // Turned off while Borduro runs, Windows gives silence and no error; already off, Chromium remembers the refusal until
    // Borduro restarts. Refused here before either, the rider reads why, and can ask again as soon as it is allowed.
    const silent = permission === "media" && (details as MediaAccessPermissionRequest).mediaTypes?.includes("audio") && microphoneOff();
    callback(!silent && isAppPage(requester.getURL(), appUrl));
  });
  // Electron gives no requester for a frame of another site, and the app has none.
  session.setPermissionCheckHandler((requester) => requester !== null && isAppPage(requester.getURL(), appUrl));
}
