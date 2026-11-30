import { app, BrowserWindow, dialog, globalShortcut, ipcMain } from "electron";
import fs from "node:fs";
import path from "node:path";
import { validateCoachRequest } from "../../src/coach/request";
import type { ProfileMessage, SetupStatus, WindowMode } from "../shared/api";
import type { Settings } from "../shared/settings";
import { phrase } from "./coachClient";
import { watchGameFile } from "./gameFile";
import { activitiesDir, computeProfile, listRides, loadRide } from "./history";
import { checkServer } from "./serverCheck";
import { SettingsStore } from "./settingsStore";

// Outil de developpement : COACH_USER_DATA isole les reglages (tests automatises).
if (process.env.COACH_USER_DATA) app.setPath("userData", process.env.COACH_USER_DATA);
const settings = new SettingsStore(path.join(app.getPath("userData"), "settings.json"));

/** Dossier des sorties : reglage de l'utilisateur, sinon Documents/Zwift/Activities. */
const ridesDir = () => settings.get().activitiesDir || activitiesDir(app.getPath("documents"));

let stopWatcher: (() => void) | undefined;
function startWatcher(win: BrowserWindow) {
  stopWatcher?.();
  stopWatcher = watchGameFile(ridesDir(), (m) => {
    if (!win.isDestroyed()) win.webContents.send("game:progress", m);
  });
}

let pendingBleChoice: ((deviceId: string) => void) | undefined;
/** Type de capteur en cours de recherche (annonce par l'interface juste avant). */
let expectedKind: "power" | "hr" | undefined;
let lastDevices: { id: string; name: string }[] = [];

/** Raccourcis clavier globaux : ils marchent meme quand Zwift a le clavier. */
const SHORTCUTS: Record<string, string> = {
  "CommandOrControl+Shift+A": "je peux attaquer ?",
  "CommandOrControl+Shift+E": "comment je suis ?",
};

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
    lastDevices = devices.map((d) => ({ id: d.deviceId, name: d.deviceName || "Capteur sans nom" }));
    // Capteur deja choisi une fois : on le reprend directement, sans afficher la liste.
    const known = expectedKind ? settings.get().devices[expectedKind] : undefined;
    const match = known && lastDevices.find((d) => d.id === known.id || d.name === known.name);
    if (match) {
      chooseDevice(match.id);
      return;
    }
    win.webContents.send("ble:devices", lastDevices);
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
  win.webContents.once("did-finish-load", () => startWatcher(win));
  win.on("closed", () => stopWatcher?.());
  return win;
}

function chooseDevice(id: string) {
  const device = lastDevices.find((d) => d.id === id);
  if (device && expectedKind) settings.update({ devices: { ...settings.get().devices, [expectedKind]: device } });
  pendingBleChoice?.(id);
  pendingBleChoice = undefined;
}

ipcMain.on("ble:expect", (_event, kind: "power" | "hr") => {
  expectedKind = kind;
});
ipcMain.on("ble:choose", (_event, id: string) => chooseDevice(id));
ipcMain.on("ble:forget", (_event, kind: "power" | "hr") => {
  const devices = { ...settings.get().devices };
  delete devices[kind];
  settings.update({ devices });
});

let profileCache: Promise<ProfileMessage> | undefined;

ipcMain.handle("profile:get", () => {
  profileCache ??= computeProfile(ridesDir(), settings.get().safety).then(
    (p) => ({ ok: true as const, ...p }),
    (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }),
  );
  return profileCache;
});
ipcMain.handle("rides:list", () => listRides(ridesDir()));
ipcMain.handle("rides:load", (_event, file: string) => loadRide(ridesDir(), file));
// On reverifie la requete ici aussi : seuls des faits valides sortent de l'ordinateur.
ipcMain.handle("coach:phrase", (_event, request: unknown) => phrase(validateCoachRequest(request), settings.get()));

ipcMain.handle("settings:get", () => settings.get());
ipcMain.handle("settings:set", (event, patch: Partial<Settings>) => {
  const before = settings.get();
  const after = settings.update(patch);
  // Le profil depend du dossier et de la marge : on le recalculera a la prochaine demande.
  if (before.safety !== after.safety || before.activitiesDir !== after.activitiesDir) profileCache = undefined;
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && before.activitiesDir !== after.activitiesDir) startWatcher(win);
  return after;
});
ipcMain.handle("folder:choose", async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const options = { properties: ["openDirectory" as const], defaultPath: ridesDir() };
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  return r.canceled ? undefined : r.filePaths[0];
});
ipcMain.handle("setup:status", (): SetupStatus => {
  const dir = ridesDir();
  return { activitiesDir: dir, exists: fs.existsSync(dir), rides: listRides(dir).length };
});
// Journal de course : enregistre sur l'ordinateur uniquement (resume + questions, aucune serie de watts).
// Un fichier par course, nomme d'apres l'heure de depart : un nouvel enregistrement le remplace.
ipcMain.handle("race:save", async (_event, journal: { date?: unknown }) => {
  const dir = path.join(app.getPath("userData"), "courses");
  await fs.promises.mkdir(dir, { recursive: true });
  const stamp = typeof journal.date === "string" ? journal.date : new Date().toISOString();
  const file = path.join(dir, `${stamp.replace(/[^0-9T]/g, "-")}.json`);
  await fs.promises.writeFile(file, JSON.stringify(journal, null, 2));
  return file;
});

ipcMain.handle("server:check", () => checkServer(settings.get().serverUrl, settings.get().token));

ipcMain.on("window:mode", (event, mode: WindowMode) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const race = mode === "race";
  if (race) {
    for (const [accelerator, question] of Object.entries(SHORTCUTS)) {
      globalShortcut.register(accelerator, () => win.webContents.send("shortcut:ask", question));
    }
  } else {
    globalShortcut.unregisterAll();
  }
  win.setAlwaysOnTop(race, "floating");
  win.setVisibleOnAllWorkspaces(race, { visibleOnFullScreen: true });
  if (race) win.setBounds({ width: 340, height: 540 }, true);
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

app.on("will-quit", () => globalShortcut.unregisterAll());

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
