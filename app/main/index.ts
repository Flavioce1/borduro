import { app, BrowserWindow, ipcMain } from "electron";
import path from "node:path";
import { validateCoachRequest } from "../../src/coach/request";
import type { ProfileMessage, WindowMode } from "../shared/api";
import { phrase } from "./coachClient";
import { watchGameFile } from "./gameFile";
import { activitiesDir, computeProfile, listRides, loadRide } from "./history";

// Adresse du serveur et jeton d'abonne. En developpement : serveur local (npm run server).
const serverConfig = {
  serverUrl: process.env.COACH_SERVER_URL ?? "http://127.0.0.1:8787",
  token: process.env.COACH_TOKEN ?? "jeton-de-dev",
};

let pendingBleChoice: ((deviceId: string) => void) | undefined;

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 420,
    height: 760,
    minWidth: 300,
    minHeight: 420,
    backgroundColor: "#121211",
    title: "coach-course",
    webPreferences: {
      preload: path.join(import.meta.dirname, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
    },
  });

  // Web Bluetooth : Chrome affiche normalement sa propre liste de capteurs. Electron n'en a pas,
  // donc on recoit la liste ici et on l'envoie a l'interface, qui l'affiche avec notre style.
  win.webContents.on("select-bluetooth-device", (event, devices, callback) => {
    event.preventDefault();
    pendingBleChoice = callback;
    win.webContents.send(
      "ble:devices",
      devices.map((d) => ({ id: d.deviceId, name: d.deviceName || "Capteur sans nom" })),
    );
  });

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(path.join(import.meta.dirname, "../renderer/index.html"));

  // Outil de developpement : COACH_SCREENSHOT=/chemin/image.png enregistre une capture puis quitte.
  const shot = process.env.COACH_SCREENSHOT;
  if (shot) {
    win.webContents.once("did-finish-load", () => {
      // COACH_DEV_SCRIPT : fichier JavaScript execute dans l'interface avant la capture (tests manuels automatises).
      const script = process.env.COACH_DEV_SCRIPT;
      if (script) void import("node:fs").then((fs) => win.webContents.executeJavaScript(fs.readFileSync(script, "utf8"), true));
      setTimeout(async () => {
        const image = await win.webContents.capturePage();
        await import("node:fs").then((fs) => fs.promises.writeFile(shot, image.toPNG()));
        app.quit();
      }, Number(process.env.COACH_SCREENSHOT_DELAY ?? 1500));
    });
  }

  // On attend que l'interface soit chargee pour qu'elle recoive la premiere lecture du fichier.
  win.webContents.once("did-finish-load", () => {
    const stopWatching = watchGameFile(app.getPath("documents"), (m) => {
      if (!win.isDestroyed()) win.webContents.send("game:progress", m);
    });
    win.on("closed", stopWatching);
  });
  return win;
}

ipcMain.on("ble:choose", (_event, id: string) => {
  pendingBleChoice?.(id);
  pendingBleChoice = undefined;
});

const ridesDir = () => activitiesDir(app.getPath("documents"));
let profileCache: Promise<ProfileMessage> | undefined;

ipcMain.handle("profile:get", () => {
  profileCache ??= computeProfile(ridesDir()).then(
    (p) => ({ ok: true as const, ...p }),
    (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }),
  );
  return profileCache;
});
ipcMain.handle("rides:list", () => listRides(ridesDir()));
ipcMain.handle("rides:load", (_event, file: string) => loadRide(ridesDir(), file));
// On reverifie la requete ici aussi : seuls des faits valides sortent de l'ordinateur.
ipcMain.handle("coach:phrase", (_event, request: unknown) => phrase(validateCoachRequest(request), serverConfig));

ipcMain.on("window:mode", (event, mode: WindowMode) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const race = mode === "race";
  win.setAlwaysOnTop(race, "floating");
  win.setVisibleOnAllWorkspaces(race, { visibleOnFullScreen: true });
  if (race) win.setBounds({ width: 340, height: 500 }, true);
  else win.setBounds({ width: 420, height: 760 }, true);
});

ipcMain.on("window:always-on-top", (event, on: boolean) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  // Niveau "floating" : au-dessus des fenetres normales, y compris le jeu en mode fenetre.
  win.setAlwaysOnTop(on, "floating");
  win.setVisibleOnAllWorkspaces(on, { visibleOnFullScreen: true });
});

void app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
