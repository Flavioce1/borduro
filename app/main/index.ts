import { app, BrowserWindow, dialog, globalShortcut, ipcMain, nativeTheme, safeStorage, type Rectangle } from "electron";
import fs from "node:fs";
import path from "node:path";
import { validateCoachRequest } from "../../src/coach/request";
import type { RivalsSnapshot } from "../../src/rivals/types";
import type { GameProgressMessage, ProfileMessage, RaceJournal, SetupStatus, WindowMode, ZwiftRouteInfo } from "../shared/api";
import type { Settings } from "../shared/settings";
import { phrase } from "./coachClient";
import { watchActivitiesDir, watchGameFile } from "./gameFile";
import { computeProfile, importFitFiles, listRides, loadRide } from "./history";
import { alwaysOnTopLevel, defaultActivitiesDir } from "./platform";
import { deleteRace, listRaces, saveRace } from "./raceJournal";
import { checkSauceServer, watchSauceRivals } from "./rivalsClient";
import { checkServer } from "./serverCheck";
import { SettingsStore, type SecretCodec } from "./settingsStore";
import { fetchStravaRecent } from "./stravaClient";
import { downloadWhisperModel, getWhisperStatus, transcribeWav, type WhisperModelPreset } from "./whisper";
import { watchZwiftLog } from "./zwiftLog";
import { fuseProgress, Odometer } from "../../src/race/zwiftOdometer";

// Outil de developpement : COACH_USER_DATA isole les reglages (tests automatises).
if (process.env.COACH_USER_DATA) app.setPath("userData", process.env.COACH_USER_DATA);
// Le projet s'appelait "coach-course" : on reprend son dossier (reglages, capteurs connus, journal des courses).
// Les jetons chiffres par le trousseau de l'ancien nom ne sont plus lisibles : ils seront a ressaisir une fois.
else migrateLegacyUserData(path.join(app.getPath("appData"), "coach-course"), app.getPath("userData"));

const secretCodec: SecretCodec = {
  isAvailable: () => app.isReady() && safeStorage.isEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptString(plain).toString("base64"),
  decrypt: (encoded) => safeStorage.decryptString(Buffer.from(encoded, "base64")),
};

let settingsStore: SettingsStore | undefined;
const getSettingsStore = () => {
  settingsStore ??= new SettingsStore(path.join(app.getPath("userData"), "settings.json"), secretCodec);
  return settingsStore;
};

/** Dossier des sorties : reglage de l'utilisateur, sinon Documents/Zwift/Activities (Mac & Windows). */
const ridesDir = () => getSettingsStore().get().activitiesDir || defaultActivitiesDir(app.getPath("documents"));
const importedFitsDir = () => path.join(app.getPath("userData"), "imported-fits");
const profileCacheFile = () => path.join(app.getPath("userData"), "fit-cache.json");
const whisperConfig = () => {
  const s = getSettingsStore().get();
  return {
    binaryPath: s.whisperBinaryPath || undefined,
    modelPath: s.whisperModelPath || undefined,
    userDataDir: app.getPath("userData"),
    resourcesDir: process.resourcesPath,
  };
};

let lastGameProgress: GameProgressMessage | undefined;
let lastRivalsSnapshot: RivalsSnapshot | undefined;
let lastZwiftRoute: ZwiftRouteInfo | undefined;

let stopWatcher: (() => void) | undefined;
let stopActivitiesWatcher: (() => void) | undefined;
let stopLogWatcher: (() => void) | undefined;
function startWatcher(win: BrowserWindow) {
  stopWatcher?.();
  stopActivitiesWatcher?.();
  stopLogWatcher?.();
  const dir = ridesDir();
  // Le fichier FIT donne la distance exacte toutes les ~10 min ; le journal donne la position toutes les ~8 s.
  let lastFit: GameProgressMessage | undefined;
  let odometer: Odometer | undefined;
  const sendGame = (m: GameProgressMessage) => {
    lastGameProgress = m;
    if (!win.isDestroyed()) win.webContents.send("game:progress", m);
  };
  const fused = (m: GameProgressMessage): GameProgressMessage | undefined => {
    const live = m.progress && odometer ? fuseProgress(m.progress, odometer) : undefined;
    return live ? { ...m, progress: live } : undefined;
  };
  stopWatcher = watchGameFile(dir, (m) => {
    lastFit = m;
    sendGame(fused(m) ?? m);
  });
  stopActivitiesWatcher = watchActivitiesDir(dir, () => {
    profileCache = undefined;
    if (!win.isDestroyed()) win.webContents.send("profile:stale");
  });
  stopLogWatcher = watchZwiftLog(
    dir,
    (route) => {
      lastZwiftRoute = route;
      if (!win.isDestroyed()) win.webContents.send("game:route", route);
    },
    (positions) => {
      odometer = new Odometer(positions);
      const live = lastFit && fused({ ...lastFit, writeIntervalS: undefined });
      if (live) sendGame(live);
    },
  );
}

let stopRivals: (() => void) | undefined;
function syncRivalsWatcher(win: BrowserWindow) {
  stopRivals?.();
  stopRivals = undefined;
  lastRivalsSnapshot = undefined;
  const s = getSettingsStore().get();
  if (!s.rivalsEnabled) return;
  stopRivals = watchSauceRivals(s.sauceUrl, (snapshot) => {
    lastRivalsSnapshot = snapshot;
    if (!win.isDestroyed()) win.webContents.send("rivals:update", snapshot);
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
const VOICE_SHORTCUT = "CommandOrControl+Shift+V";

const NORMAL_SIZE = { width: 1060, height: 790 };
const RACE_SIZE = { width: 352, height: 550 };
const RACE_EXPANDED_SIZE = { width: 840, height: 610 };
const normalBounds = new WeakMap<BrowserWindow, Rectangle>();

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    ...NORMAL_SIZE,
    minWidth: 300,
    minHeight: 420,
    backgroundColor: "#ffffff",
    title: "Borduro",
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
    const known = expectedKind ? getSettingsStore().get().devices[expectedKind] : undefined;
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
      const script = process.env.COACH_DEV_SCRIPT;
      if (script) void import("node:fs").then((nodeFs) => win.webContents.executeJavaScript(nodeFs.readFileSync(script, "utf8"), true));
      setTimeout(async () => {
        const image = await win.webContents.capturePage();
        await import("node:fs").then((nodeFs) => nodeFs.promises.writeFile(shot, image.toPNG()));
        app.quit();
      }, Number(process.env.COACH_SCREENSHOT_DELAY ?? 1500));
    });
  }

  // On attend que l'interface soit chargee pour qu'elle recoive la premiere lecture du fichier et de Sauce.
  win.webContents.once("did-finish-load", () => {
    startWatcher(win);
    syncRivalsWatcher(win);
  });
  win.on("closed", () => {
    stopWatcher?.();
    stopActivitiesWatcher?.();
    stopLogWatcher?.();
    stopRivals?.();
  });
  return win;
}

function chooseDevice(id: string) {
  const device = lastDevices.find((d) => d.id === id);
  if (device && expectedKind) {
    const store = getSettingsStore();
    store.update({ devices: { ...store.get().devices, [expectedKind]: device } });
  }
  pendingBleChoice?.(id);
  pendingBleChoice = undefined;
}

ipcMain.on("ble:expect", (_event, kind: "power" | "hr") => {
  expectedKind = kind;
});
ipcMain.on("ble:choose", (_event, id: string) => chooseDevice(id));
ipcMain.on("ble:forget", (_event, kind: "power" | "hr") => {
  const store = getSettingsStore();
  const devices = { ...store.get().devices };
  delete devices[kind];
  store.update({ devices });
});

let profileCache: Promise<ProfileMessage> | undefined;

ipcMain.handle("profile:get", () => {
  const current = getSettingsStore().get();
  profileCache ??= computeProfile(ridesDir(), {
    safety: current.safety,
    windowDays: current.profileDays,
    extraDirs: [importedFitsDir()],
    cacheFile: profileCacheFile(),
  }).then(
    (p) => ({ ok: true as const, ...p }),
    (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }),
  );
  return profileCache;
});
ipcMain.handle("rides:list", () => listRides(ridesDir()).map(({ file, sizeKb }) => ({ file, sizeKb })));
ipcMain.handle("rides:load", (_event, file: string) => loadRide(ridesDir(), file));
// On reverifie la requete ici aussi : seuls des faits valides sortent de l'ordinateur.
ipcMain.handle("coach:phrase", (event, request: unknown, requestId?: string) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  return phrase(
    validateCoachRequest(request),
    getSettingsStore().get(),
    requestId && win
      ? (text) => {
          if (!win.isDestroyed()) win.webContents.send("coach:delta", { requestId, text });
        }
      : undefined,
  );
});

ipcMain.handle("settings:get", () => getSettingsStore().get());
ipcMain.handle("settings:set", (event, patch: Partial<Settings>) => {
  const store = getSettingsStore();
  const before = store.get();
  const after = store.update(patch);
  if (
    before.safety !== after.safety ||
    before.activitiesDir !== after.activitiesDir ||
    before.profileDays !== after.profileDays
  ) {
    profileCache = undefined;
  }
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && before.activitiesDir !== after.activitiesDir) startWatcher(win);
  if (win && (before.rivalsEnabled !== after.rivalsEnabled || before.sauceUrl !== after.sauceUrl)) {
    syncRivalsWatcher(win);
  }
  return after;
});
ipcMain.handle("game:live", () => ({
  ...(lastGameProgress && { game: lastGameProgress }),
  ...(lastRivalsSnapshot && { rivals: lastRivalsSnapshot }),
  ...(lastZwiftRoute && { route: lastZwiftRoute }),
}));
ipcMain.handle("folder:choose", async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const options = { properties: ["openDirectory" as const], defaultPath: ridesDir() };
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  return r.canceled ? undefined : r.filePaths[0];
});
ipcMain.handle("fits:import", async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const options = {
    title: "Importer des sorties .fit (Garmin, Strava…)",
    properties: ["openFile" as const, "multiSelections" as const],
    filters: [{ name: "Fichiers FIT", extensions: ["fit"] }],
  };
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  if (r.canceled || r.filePaths.length === 0) return { imported: 0 };
  const imported = await importFitFiles(r.filePaths, importedFitsDir());
  if (imported > 0) profileCache = undefined;
  return { imported };
});
ipcMain.handle("setup:status", (): SetupStatus => {
  const dir = ridesDir();
  const total = listRides(dir).length + listRides(importedFitsDir()).length;
  return { activitiesDir: dir, exists: fs.existsSync(dir), rides: total };
});

const raceDir = () => path.join(app.getPath("userData"), "courses");
ipcMain.handle("race:save", (_event, journal: RaceJournal) => saveRace(raceDir(), journal));
ipcMain.handle("race:list", () => listRaces(raceDir()));
ipcMain.handle("race:delete", (_event, date: string) => deleteRace(raceDir(), date));
ipcMain.handle("journal:export", async (event, markdown: string) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const options = {
    title: "Exporter le journal de course",
    defaultPath: path.join(app.getPath("documents"), "borduro-journal.md"),
    filters: [{ name: "Markdown", extensions: ["md"] }],
  };
  const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
  if (r.canceled || !r.filePath) return undefined;
  await fs.promises.writeFile(r.filePath, markdown, "utf8");
  return r.filePath;
});

ipcMain.handle("server:check", () => {
  const current = getSettingsStore().get();
  return checkServer(current.serverUrl, current.token);
});
ipcMain.handle("sauce:check", () => checkSauceServer(getSettingsStore().get().sauceUrl));
ipcMain.handle("strava:check", () => fetchStravaRecent(getSettingsStore().get().stravaToken));

ipcMain.handle("whisper:status", () => getWhisperStatus(whisperConfig()));
ipcMain.handle("whisper:transcribe", (_event, wav: Uint8Array) => transcribeWav(wav, whisperConfig()));
ipcMain.handle("whisper:download", async (event, preset: WhisperModelPreset = "tiny") => {
  const win = BrowserWindow.fromWebContents(event.sender);
  return downloadWhisperModel(app.getPath("userData"), preset, (percent) => {
    if (win && !win.isDestroyed()) win.webContents.send("whisper:progress", percent);
  });
});

ipcMain.on("window:mode", (event, mode: WindowMode) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const race = mode === "race";
  if (race) {
    const failed: string[] = [];
    for (const [accelerator, question] of Object.entries(SHORTCUTS)) {
      const ok = globalShortcut.register(accelerator, () => win.webContents.send("shortcut:ask", question));
      if (!ok) failed.push(accelerator);
    }
    const voiceOk = globalShortcut.register(VOICE_SHORTCUT, () => win.webContents.send("shortcut:voice"));
    if (!voiceOk) failed.push(VOICE_SHORTCUT);
    if (failed.length > 0 && !win.isDestroyed()) win.webContents.send("shortcut:warning", failed);
  } else {
    globalShortcut.unregisterAll();
  }
  win.setAlwaysOnTop(race, alwaysOnTopLevel());
  if (process.platform === "darwin") {
    win.setVisibleOnAllWorkspaces(race, { visibleOnFullScreen: true });
  }
  if (race && !normalBounds.has(win)) {
    const bounds = win.getBounds();
    normalBounds.set(win, bounds);
    win.setBounds({ ...bounds, ...RACE_SIZE }, true);
  } else if (!race) {
    const bounds = normalBounds.get(win);
    if (bounds) win.setBounds(bounds, true);
    normalBounds.delete(win);
  }
});

ipcMain.on("window:race-expanded", (event, expanded: boolean) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || !normalBounds.has(win)) return;
  const bounds = win.getBounds();
  const target = expanded ? RACE_EXPANDED_SIZE : RACE_SIZE;
  win.setBounds({ ...bounds, ...target }, true);
});

ipcMain.on("window:theme", (event, theme: "system" | "light" | "dark") => {
  nativeTheme.themeSource = theme;
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) {
    win.setBackgroundColor(nativeTheme.shouldUseDarkColors ? "#0b2d1b" : "#ffffff");
  }
});

ipcMain.on("window:always-on-top", (event, on: boolean) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  win.setAlwaysOnTop(on, alwaysOnTopLevel());
  if (process.platform === "darwin") {
    win.setVisibleOnAllWorkspaces(on, { visibleOnFullScreen: true });
  }
});

void app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  stopRivals?.();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

function migrateLegacyUserData(legacyDir: string, userDataDir: string): void {
  try {
    if (legacyDir !== userDataDir && fs.existsSync(legacyDir) && !fs.existsSync(userDataDir)) {
      fs.renameSync(legacyDir, userDataDir);
    }
  } catch {
    // Migration best effort : sans elle, l'application repart avec des reglages neufs.
  }
}
