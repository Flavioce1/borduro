import { app, BrowserWindow, clipboard, ClipboardItem, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeTheme, powerSaveBlocker, safeStorage, screen, shell, systemPreferences, utilityProcess } from "electron";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { validateCoachRequest } from "../../src/coach/request";
import type { RivalsSnapshot } from "../../src/rivals/types";
import type { BackupMessage, CourseMessage, DemoRide, GameProgressMessage, PendingRace, ProfileMessage, RaceJournal, RestoreMessage, SetupStatus, StravaStatusMessage, WindowMode, ZwiftRouteInfo } from "../shared/api";
import { withoutKeyMasks, type Settings } from "../shared/settings";
import { BUILTIN_SHORTCUTS, refusalReason, registerShortcuts, remoteKeyProblem, type ShortcutHost, type ShortcutProblem } from "../shared/shortcuts";
import { BACKUP_EXTENSION, BackupError, restoreBackup, writeBackup } from "./backup";
import { BleDevicePicker, type BleKind, type SavedBleDevice } from "./bleDevicePicker";
import { checkCoach } from "./coachCheck";
import { phrase } from "./coachClient";
import { listModels, phraseDirect } from "./directLlm";
import { eraseIfRequested, requestErase } from "./erase";
import { fileProblem } from "./fileProblem";
import { computeProfile, importFitFiles, isRefused, listGameRides, listImportedRides, listRides, loadRide } from "./history";
import { alwaysOnTopLevel, appMenu, zwiftFolders, type ZwiftFolders } from "./platform";
import { createRacePowerBlocker } from "./powerSave";
import { deleteRace, flushRaces, hasPendingRaces, listRaces, raceRecords, removeUnfinishedWrites, saveRace } from "./raceJournal";
import { imageFileName, pngBytes } from "./shareImage";
import { RaceWindow } from "./raceWindow";
import { endPendingRace, isRaceInProgress, pendingRace, RaceInProgressStore, resumeRace, saveInterrupted } from "./raceInProgress";
import { buildRiderFacts } from "../../src/coach/rider";
import { buildProgress } from "../../src/history/progress";
import { checkSauceServer, watchSauceRivals } from "./rivalsClient";
import { SettingsStore, type SecretCodec } from "./settingsStore";
import { connectStrava, revokeAccess } from "./stravaAuth";
import { StravaStore } from "./stravaStore";
import { syncStrava, type StravaSyncResult } from "./stravaSync";
import { weekSummary } from "../../src/strava/activities";
import { Parakeet, PARAKEET_MODEL } from "./parakeet";
import { VoiceInput } from "./voiceInput";
import { removeLeftRecordings, whisperThreads } from "./whisper";
import { followZwift, watchZwift } from "./zwift";
import { migrateLegacyUserData } from "./userDataMigration";
import { guardWindow } from "./windowGuard";
import { reloadAfterCrash } from "./windowRecovery";
import { SensorLogWriter } from "./sensorLogFile";
import { NeuralVoiceService, type WorkerHandle } from "./neuralVoice";
import type { WorkerReply, WorkerRequest } from "./neuralVoiceProtocol";
import { GameIcons } from "./gameIcons";
import { macAppIcon } from "./macAppIcon";
import { ZWIFT_LOG_FRESH_MS } from "../../src/game/zwift";
import { listPrograms, windowsProgramPath } from "./gameProcess";
import { ScreenReader, type ScreenWorkerHandle, type ScreenWorkerReply } from "./screenReader";
import { ScreenTrial } from "./screenTrial";
import { SCREEN_MODEL, type ScreenFrame } from "../shared/screen";
import { modelDir } from "./voiceModel";
import { NEURAL_MODEL, NEURAL_MODELS, neuralVoice as findVoice, type VoiceStatus, type NeuralSynthesisRequest } from "../shared/neuralVoice";
import { getLanguage, isLanguage, languageFromLocale, setLanguage, t } from "../shared/i18n";

// Development variables that replace the page or run a script in it. An installed app ignores them: whoever starts it
// could otherwise act with the permissions the rider gave Borduro (microphone, screen).
const devEnv: NodeJS.ProcessEnv = app.isPackaged ? {} : process.env;
// Dev tool: COACH_USER_DATA isolates the settings (automated tests).
const legacyUserData = process.env.COACH_USER_DATA ? undefined : path.join(app.getPath("appData"), "coach-course");
if (process.env.COACH_USER_DATA) app.setPath("userData", process.env.COACH_USER_DATA);
// The project used to be called "coach-course": take over its data (settings, known sensors, race journal).
// Tokens encrypted by the keychain under the old name can no longer be read: they must be entered again, once.
if (legacyUserData) migrateLegacyUserData(legacyUserData, app.getPath("userData"));

// One Borduro at a time per user data folder: two would each keep the settings in memory and overwrite the other's.
const firstInstance = app.requestSingleInstanceLock();
if (!firstInstance) app.quit();
app.on("second-instance", () => {
  const [win] = BrowserWindow.getAllWindows();
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

// Values written by the former synchronous API (encryptString) decrypt the same way.
const secretCodec: SecretCodec = {
  isAvailable: () => (app.isReady() ? safeStorage.isAsyncEncryptionAvailable() : Promise.resolve(false)),
  encrypt: async (plain) => (await safeStorage.encryptStringAsync(plain)).toString("base64"),
  decrypt: async (encoded) => {
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(encoded, "base64"));
    return { text: result, reseal: shouldReEncrypt };
  },
};

// Both files are read once the app is ready (the keychain is only reachable then), before the first window.
let settingsStore: SettingsStore | undefined;
let stravaStore: StravaStore | undefined;
async function loadStores() {
  settingsStore = await SettingsStore.load(
    path.join(app.getPath("userData"), "settings.json"),
    secretCodec,
    languageFromLocale(app.getLocale()),
  );
  setLanguage(settingsStore.get().language);
  stravaStore = await StravaStore.load(path.join(app.getPath("userData"), "strava.json"), secretCodec);
}
const getSettingsStore = () => {
  if (!settingsStore) throw new Error("Settings read before the app is ready");
  return settingsStore;
};

let knownDocumentsDir: string | undefined;
/** Asked once: Windows refuses to give a Documents folder that is on a missing drive or was deleted. */
function documentsDir(): string {
  if (knownDocumentsDir === undefined) {
    try {
      knownDocumentsDir = app.getPath("documents");
    } catch {
      knownDocumentsDir = path.join(app.getPath("home"), "Documents");
    }
  }
  return knownDocumentsDir;
}
/** Rides folders: the one chosen in the settings, alone, otherwise Zwift's own. */
const rideFolders = (): ZwiftFolders => {
  const chosen = getSettingsStore().get().activitiesDir;
  return chosen ? { live: chosen, earlier: [] } : zwiftFolders(documentsDir());
};
const ridesDir = () => rideFolders().live;
const importedFitsDir = () => path.join(app.getPath("userData"), "imported-fits");
const profileCacheFile = () => path.join(app.getPath("userData"), "fit-cache.json");
const courseIndexFile = () => path.join(app.getPath("userData"), "course-index.json");
const getStravaStore = () => {
  if (!stravaStore) throw new Error("Strava data read before the app is ready");
  return stravaStore;
};
/** whisper-cli shipped with the app: <resources>/whisper once packaged, resources/whisper/<platform>-<arch> in development. */
const bundledWhisperDir = () =>
  app.isPackaged
    ? path.join(process.resourcesPath, "whisper")
    : path.join(app.getAppPath(), "resources", "whisper", `${process.platform}-${process.arch}`);
const whisperConfig = () => {
  const s = getSettingsStore().get();
  return {
    binaryPath: s.whisperBinaryPath || undefined,
    modelPath: s.whisperModelPath || undefined,
    userDataDir: app.getPath("userData"),
    bundledDir: bundledWhisperDir(),
    language: s.language,
    threads: whisperThreads(),
  };
};
const parakeet = new Parakeet({
  dir: path.join(app.getPath("userData"), "models", PARAKEET_MODEL.id),
  addonPath: sherpaAddonPath(),
  fork: (args) => forkVoiceWorker("parakeetWorker.js", args),
  onStatus: () => voiceInput.publish(),
});
void parakeet.model.refresh();
const voiceInput = new VoiceInput({
  config: whisperConfig,
  parakeet,
  packaged: app.isPackaged,
  broadcast: (status) => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("whisper:status", status);
  },
});

let lastGameProgress: GameProgressMessage | undefined;
let lastRivalsSnapshot: RivalsSnapshot | undefined;
let lastZwiftRoute: ZwiftRouteInfo | undefined;
let lastCourse: CourseMessage | undefined;

let stopWatcher: (() => void) | undefined;
function startWatcher(win: BrowserWindow) {
  stopWatcher?.();
  const send = (channel: string, message?: unknown) => {
    if (!win.isDestroyed()) win.webContents.send(channel, message);
  };
  let first = true;
  stopWatcher = followZwift(rideFolders, ({ live, earlier }) => {
    lastCourse = undefined;
    if (!first) {
      profileCache = undefined;
      send("profile:stale");
    }
    first = false;
    return watchZwift(live, {
      onProgress: (m) => {
        lastGameProgress = m;
        send("game:progress", m);
      },
      onRoute: (route) => {
        lastZwiftRoute = route;
        send("game:route", route);
      },
      onNewRide: () => {
        profileCache = undefined;
        send("profile:stale");
      },
      onCourse: (course) => {
        lastCourse = course;
        send("game:course", course);
      },
    }, { earlierDirs: earlier, courseIndexFile: courseIndexFile(), weightKg: () => getSettingsStore().get().weightKg, running: () => screenReader.runs("zwift") });
  });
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

const blePicker = new BleDevicePicker();

/**
 * Global keyboard shortcuts: they work even when Zwift has keyboard focus. The question follows the app language.
 * The rider's handlebar remote keys (Settings) ask by voice and "Status?", like ⌘⇧V and ⌘⇧E.
 */
function raceShortcuts(win: BrowserWindow) {
  const ask = (question: () => string) => () => win.webContents.send("shortcut:ask", question());
  const voice = () => win.webContents.send("shortcut:voice");
  const { remoteVoiceKey, remoteStatusKey } = getSettingsStore().get();
  return [
    { role: "attack" as const, accelerator: BUILTIN_SHORTCUTS.attack, run: ask(() => t("can I attack?")) },
    { role: "status" as const, accelerator: BUILTIN_SHORTCUTS.status, run: ask(() => t("how am I doing?")) },
    { role: "voice" as const, accelerator: BUILTIN_SHORTCUTS.voice, run: voice },
    ...(remoteVoiceKey ? [{ role: "remote-voice" as const, accelerator: remoteVoiceKey, run: voice }] : []),
    ...(remoteStatusKey ? [{ role: "remote-status" as const, accelerator: remoteStatusKey, run: ask(() => t("how am I doing?")) }] : []),
  ];
}

const shortcutHost: ShortcutHost = {
  platform: process.platform,
  register: (accelerator, callback) => globalShortcut.register(accelerator, callback),
  // Media keys on macOS need the app to be trusted for Accessibility (Electron's globalShortcut documentation).
  trustedForMediaKeys: () => process.platform !== "darwin" || systemPreferences.isTrustedAccessibilityClient(false),
};

const NORMAL_SIZE = { width: 1060, height: 790 };
const raceWindows = new WeakMap<BrowserWindow, RaceWindow>();
const racePowerBlocker = createRacePowerBlocker(powerSaveBlocker);
/** The canvas color of each theme (--canvas in tokens.css), shown while the page loads or the window resizes. */
const WINDOW_BACKGROUND = { light: "#f1f4ee", dark: "#07130d" };
const windowBackground = () => (nativeTheme.shouldUseDarkColors ? WINDOW_BACKGROUND.dark : WINDOW_BACKGROUND.light);

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    ...NORMAL_SIZE,
    minWidth: 300,
    minHeight: 420,
    backgroundColor: windowBackground(),
    title: "Borduro",
    // macOS: the app bar stands in for the title bar, with the window buttons inside it.
    ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 22 } } : {}),
    webPreferences: {
      preload: path.join(import.meta.dirname, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
    },
  });
  const race = new RaceWindow(win, (bounds) => screen.getDisplayMatching(bounds).workArea);
  raceWindows.set(win, race);
  // Windows and Linux would give the menu a bar of its own, even in the small race window.
  if (!devEnv.ELECTRON_RENDERER_URL) win.setMenuBarVisibility(false);
  const appUrl = devEnv.ELECTRON_RENDERER_URL ?? pathToFileURL(path.join(import.meta.dirname, "../renderer/index.html")).href;
  guardWindow(win.webContents, win.webContents.session, appUrl, async () =>
    process.platform === "darwin"
      ? systemPreferences.askForMediaAccess("microphone")
      : process.platform !== "win32" || systemPreferences.getMediaAccessStatus("microphone") !== "denied",
  );
  // No spelling dictionary: Chromium would fetch one from Google as the app starts, and nothing is downloaded unasked.
  win.webContents.session.setSpellCheckerLanguages([]);
  // Links to the web (e.g. Strava's API settings) open in the browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  // Web Bluetooth: Chrome normally shows its own sensor picker. Electron has none,
  // so the list arrives here and is forwarded to the UI, which renders it in our style.
  win.webContents.on("select-bluetooth-device", (event, devices, callback) => {
    event.preventDefault();
    const result = blePicker.select(devices, callback, getSettingsStore().get().devices);
    if (result.matched) {
      saveRememberedDevice(result.saved);
      return;
    }
    win.webContents.send("ble:devices", result.devices);
  });

  void win.loadURL(appUrl);

  // Dev tool: COACH_SCREENSHOT=/path/image.png saves a screenshot, then quits.
  const shot = devEnv.COACH_SCREENSHOT;
  if (shot) {
    win.webContents.once("did-finish-load", () => {
      const script = devEnv.COACH_DEV_SCRIPT;
      if (script) void import("node:fs").then((nodeFs) => win.webContents.executeJavaScript(nodeFs.readFileSync(script, "utf8"), true));
      setTimeout(async () => {
        const image = await win.webContents.capturePage();
        await import("node:fs").then((nodeFs) => nodeFs.promises.writeFile(shot, image.toPNG()));
        app.quit();
      }, Number(devEnv.COACH_SCREENSHOT_DELAY ?? 1500));
    });
  }

  reloadAfterCrash(win.webContents, {
    onGiveUp: () => {
      const message = t("Borduro's window keeps stopping. Quit Borduro and open it again: a race in progress is saved and can be resumed.");
      void dialog.showMessageBox({ type: "error", title: "Borduro", message });
    },
  });
  // A page loaded again in the middle of a race (crash, reload) shows the start screen, not the race window.
  win.webContents.on("did-finish-load", () => {
    if (raceWindow) setWindowMode(win, "normal");
  });
  // Wait for the UI to load so it receives the first read of the file and of Sauce.
  win.webContents.once("did-finish-load", () => {
    startWatcher(win);
    syncRivalsWatcher(win);
    void gameIcons.load();
    screenReader.start();
  });
  win.on("closed", () => {
    screenReader.stop();
    blePicker.reset();
    stopWatcher?.();
    stopRivals?.();
    racePowerBlocker.stop();
    race.stop();
    // The race keys would otherwise still be held, and act on a window that no longer exists.
    globalShortcut.unregisterAll();
    voiceInput.race(false);
    raceWindow = false;
  });
  return win;
}

function saveRememberedDevice(saved: SavedBleDevice | undefined) {
  if (!saved) return;
  const store = getSettingsStore();
  store.update({ devices: { ...store.get().devices, [saved.kind]: saved.device } });
}

ipcMain.on("ble:expect", (_event, kind: BleKind) => {
  blePicker.expect(kind);
});
ipcMain.on("ble:choose", (_event, id: string) => saveRememberedDevice(blePicker.choose(id)));
// Sensor log file: drop-outs analysed after the ride (scripts/sensor-log-report.ts). Local only.
const APP_START_MS = Date.now() - Math.round(process.uptime() * 1000);
let sensorLog: SensorLogWriter | undefined;
const getSensorLog = () =>
  (sensorLog ??= new SensorLogWriter({
    dir: path.join(app.getPath("userData"), "logs"),
    appStartMs: APP_START_MS,
    session: { app: app.getVersion(), platform: process.platform, arch: process.arch },
  }));
ipcMain.on("sensorlog:event", (_event, event: unknown) => {
  getSensorLog().write(event);
});
ipcMain.handle("sensorlog:show", async () => {
  shell.showItemInFolder(await getSensorLog().revealPath());
});

ipcMain.on("ble:forget", (_event, kind: "power" | "hr") => {
  const store = getSettingsStore();
  const devices = { ...store.get().devices };
  delete devices[kind];
  store.update({ devices });
});

let profileCache: Promise<ProfileMessage> | undefined;
const raceDir = () => path.join(app.getPath("userData"), "courses");

ipcMain.handle("profile:get", () => {
  const current = getSettingsStore().get();
  profileCache ??= (async (): Promise<ProfileMessage> => {
    const { live, earlier } = rideFolders();
    const [p, races] = await Promise.all([
      computeProfile(live, {
        earlierDirs: earlier,
        safety: current.safety,
        windowDays: current.profileDays,
        extraDirs: [importedFitsDir()],
        cacheFile: profileCacheFile(),
        stravaRides: getStravaStore().get().rides,
        typedBests: current.typedBests,
      }),
      // The journal only adds the race summary: an unreadable journal must not block the profile.
      listRaces(raceDir()).catch(() => []),
    ]);
    const { rideStats, ...profile } = p;
    const nowMs = Date.now();
    const rider = buildRiderFacts({
      model: p.model,
      curve: p.curve,
      profileRides: p.rides,
      rides: rideStats,
      races: raceRecords(races),
      nowMs,
    });
    const progress = buildProgress(rideStats, p.model.cp, nowMs);
    return { ok: true as const, ...profile, rider, progress };
  })().catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
  return profileCache;
});
// Dev tool: COACH_DEMO_RIDE=latest plays back the newest Zwift ride so the automated UI test and the
// README screenshots can drive a race without sensors. Normal use never sets it: the only demo
// the app offers is a made-up race (src/demo/demoRace.ts), never a recorded ride.
ipcMain.handle("demo:ride", async (): Promise<DemoRide | null> => {
  if (process.env.COACH_DEMO_RIDE !== "latest") return null;
  const newest = listRides(ridesDir())[0];
  if (!newest) return null;
  const speed = Number(process.env.COACH_DEMO_SPEED);
  return { file: newest.file, samples: await loadRide(ridesDir(), newest.file), speed: speed > 0 ? speed : 10 };
});
// Validate the request here too: only valid facts leave the computer.
ipcMain.handle("coach:phrase", (event, request: unknown, requestId?: string) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const settings = getSettingsStore().get();
  // Without an AI, the race window keeps the computed answer and does not ask: nothing may leave from here either.
  if (settings.aiMode === "none") return { error: "No AI", ms: 0 };
  const valid = validateCoachRequest(request);
  const onDelta =
    requestId && win
      ? (text: string) => {
          if (!win.isDestroyed()) win.webContents.send("coach:delta", { requestId, text });
        }
      : undefined;
  // The Borduro server, or the rider's own model (API key or local model).
  return settings.aiMode === "server" ? phrase(valid, settings, onDelta) : phraseDirect(valid, settings.aiMode, settings, onDelta);
});

// API keys and the access token never go back to the interface: it sees a mask, sent back unchanged to keep them.
ipcMain.handle("settings:get", () => getSettingsStore().shown());
ipcMain.on("settings:language", (event) => {
  event.returnValue = getLanguage();
});
ipcMain.handle("settings:set", (event, patch: Partial<Settings>) => {
  // These two name programs the app runs: they are set in the settings file only, never by the page.
  const { whisperBinaryPath: _binary, whisperModelPath: _model, ...allowed } = withoutKeyMasks(patch);
  return applySettings(allowed, BrowserWindow.fromWebContents(event.sender));
});
/** Development keeps Electron's own menu, for its tools. */
function setMenu() {
  if (!devEnv.ELECTRON_RENDERER_URL) Menu.setApplicationMenu(Menu.buildFromTemplate(appMenu()));
}
/** Saves the change and has the running app follow it; returns the settings as the interface sees them. */
function applySettings(patch: Partial<Settings>, win: BrowserWindow | null): Settings {
  const store = getSettingsStore();
  const before = store.get();
  const after = store.update(patch);
  setLanguage(after.language);
  if (before.language !== after.language) {
    setMenu();
    // What already failed was told in the former language.
    voiceInput.forgetFailures();
    neuralVoice.forgetFailures();
    pocket.forgetFailures();
  }
  if (
    before.safety !== after.safety ||
    before.activitiesDir !== after.activitiesDir ||
    before.profileDays !== after.profileDays ||
    before.typedBests?.typedAtMs !== after.typedBests?.typedAtMs ||
    // What the rides lack for a profile is said in the language of the moment.
    before.language !== after.language
  ) {
    profileCache = undefined;
  }
  if (win && before.activitiesDir !== after.activitiesDir) startWatcher(win);
  if (win && (before.rivalsEnabled !== after.rivalsEnabled || before.sauceUrl !== after.sauceUrl)) {
    syncRivalsWatcher(win);
  }
  if (before.screenTrial && !after.screenTrial) void screenTrial.end();
  if (before.readGameScreen !== after.readGameScreen || before.screenTrial !== after.screenTrial) void screenReader.tick();
  return store.shown();
}
ipcMain.handle("game:live", () => ({
  ...(lastGameProgress && { game: lastGameProgress }),
  ...(lastRivalsSnapshot && { rivals: lastRivalsSnapshot }),
  ...(lastZwiftRoute && { route: lastZwiftRoute }),
  ...(lastCourse && { course: lastCourse }),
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
    title: t("Import .fit rides (Garmin, Strava…)"),
    properties: ["openFile" as const, "multiSelections" as const],
    filters: [{ name: t("FIT files"), extensions: ["fit"] }],
  };
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  if (r.canceled || r.filePaths.length === 0) return { imported: 0 };
  const imported = await importFitFiles(r.filePaths, importedFitsDir());
  if (imported === 0) throw new Error("None of the chosen files could be imported"); // shown by the screen that asked
  profileCache = undefined;
  return { imported };
});
ipcMain.handle("setup:status", (): SetupStatus => {
  const { live, earlier } = rideFolders();
  const total = listGameRides([live, ...earlier]).length + listImportedRides(importedFitsDir()).length;
  return { activitiesDir: live, exists: fs.existsSync(live), refused: isRefused(live), rides: total };
});

ipcMain.handle("race:save", (_event, journal: RaceJournal) => {
  // The race summary is part of what the coach knows: the next profile read includes this race.
  profileCache = undefined;
  return saveRace(raceDir(), journal);
});
ipcMain.handle("race:list", () => listRaces(raceDir()));

/**
 * The race in progress, saved while it goes on so a crash, a quit or a restart does not lose it
 * (race-in-progress.json in the app's data folder; see src/race/resume.ts).
 */
let raceInProgress: RaceInProgressStore | undefined;
const getRaceInProgress = () =>
  (raceInProgress ??= new RaceInProgressStore(path.join(app.getPath("userData"), "race-in-progress.json"), async (previous) => {
    // A new race started while the one left by the last session was never settled: it goes to the journal first.
    if (await saveInterrupted(previous, raceDir())) profileCache = undefined;
  }));
/**
 * Decided once, so a reload of the window gets the same answer (an interrupted race is saved only once), until a race
 * is ridden: the page then no longer holds it after a crash, a reload or a closed window, and must be offered it again.
 */
let pendingDecision: Promise<PendingRace | undefined> | undefined;
const decidePending = async () => {
  // The last save of a page that just died may still be on its way to the disk.
  await getRaceInProgress().flush();
  const pending = await pendingRace({ store: getRaceInProgress(), journalDir: raceDir(), activitiesDir: ridesDir(), nowMs: Date.now() });
  if (pending?.kind === "interrupted") profileCache = undefined;
  return pending;
};
ipcMain.handle("race:autosave", (_event, state: unknown) => {
  if (!isRaceInProgress(state)) throw new Error("Invalid race in progress");
  pendingDecision = undefined;
  return getRaceInProgress().write(state);
});
ipcMain.handle("race:clear-progress", (_event, date: unknown) => getRaceInProgress().clear(typeof date === "string" ? date : undefined));
ipcMain.handle("race:pending", () => (pendingDecision ??= decidePending()));
ipcMain.handle("race:resume", async () => {
  const resumed = await resumeRace(getRaceInProgress(), ridesDir());
  pendingDecision = undefined;
  return resumed;
});
ipcMain.handle("race:end-pending", async (_event, action: unknown) => {
  const journal = await endPendingRace(getRaceInProgress(), raceDir(), action === "save" ? "save" : "discard");
  pendingDecision = undefined;
  if (journal) profileCache = undefined;
  return journal;
});
ipcMain.handle("race:delete", (_event, date: string) => {
  profileCache = undefined;
  return deleteRace(raceDir(), date);
});
ipcMain.handle("journal:export", async (event, markdown: string) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const options = {
    title: t("Export race journal"),
    defaultPath: path.join(documentsDir(), "borduro-journal.md"),
    filters: [{ name: "Markdown", extensions: ["md"] }],
  };
  const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
  if (r.canceled || !r.filePath) return undefined;
  await fs.promises.writeFile(r.filePath, markdown, "utf8");
  return r.filePath;
});

ipcMain.handle("image:save", async (event, png: unknown, name: unknown) => {
  const bytes = pngBytes(png);
  const win = BrowserWindow.fromWebContents(event.sender);
  const options = {
    title: t("Save the image"),
    defaultPath: path.join(app.getPath("pictures"), imageFileName(name)),
    filters: [{ name: "PNG", extensions: ["png"] }],
  };
  const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
  if (r.canceled || !r.filePath) return undefined;
  await fs.promises.writeFile(r.filePath, bytes);
  return r.filePath;
});
ipcMain.handle("image:copy", async (_event, png: unknown) => {
  await clipboard.write([new ClipboardItem({ "image/png": new Blob([new Uint8Array(pngBytes(png))], { type: "image/png" }) })]);
});

// The rider's data: the page only asks. The files are chosen in the system's own windows, opened from here.
const backupFolders = () => ({ raceDir: raceDir(), importDir: importedFitsDir() });
const backupFilter = () => [{ name: t("Borduro backup"), extensions: [BACKUP_EXTENSION] }];
ipcMain.handle("data:backup", async (event): Promise<BackupMessage | undefined> => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const now = new Date();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  const options = {
    title: t("Save a backup"),
    defaultPath: path.join(documentsDir(), `borduro-${day}.${BACKUP_EXTENSION}`),
    filters: backupFilter(),
  };
  const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
  if (r.canceled || !r.filePath) return undefined;
  try {
    return { ok: true, file: r.filePath, ...(await writeBackup(r.filePath, getSettingsStore().get(), backupFolders())) };
  } catch (error) {
    console.error("Backup not written:", error);
    return {
      ok: false,
      message: error instanceof BackupError
        ? t("There is too much data for one backup.")
        : t("Could not write the backup. Check the free space and that this folder can be written to."),
    };
  }
});
ipcMain.handle("data:restore", async (event): Promise<RestoreMessage | undefined> => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const options = { title: t("Restore a backup"), properties: ["openFile" as const], filters: backupFilter() };
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  const file = r.filePaths[0];
  if (r.canceled || !file) return undefined;
  try {
    const { settings, ...counts } = await restoreBackup(file, backupFolders());
    return { ok: true, settings: applySettings(settings, win), ...counts };
  } catch (error) {
    console.error("Backup not restored:", error);
    if (!(error instanceof BackupError)) return { ok: false, message: t("The backup could not be read, or the disk is full. Some races may be missing: restore it again.") };
    return {
      ok: false,
      message: error.reason === "newer" ? t("This backup comes from a newer Borduro. Update Borduro, then restore it. Nothing was changed.")
        : error.reason === "too-large" ? t("This backup is too large to be read. Nothing was changed.")
          : t("This file is damaged or is not a Borduro backup. Nothing was changed."),
    };
  } finally {
    profileCache = undefined;
  }
});
ipcMain.handle("data:erase", async () => {
  if (raceWindow) throw new Error("A race is running");
  await requestErase(app.getPath("userData"));
  const { revoked } = await disconnectStrava();
  if (!revoked) {
    await dialog.showMessageBox({
      type: "warning",
      title: "Borduro",
      message: t("Strava could not be told that Borduro no longer has access. Remove Borduro in your Strava settings, under My Apps."),
    });
  }
  // The data goes at the next launch, before anything reads it (see erase.ts).
  // The portable version deletes the files it unpacked once this process ends: start the file the rider opened instead.
  const portable = process.env.PORTABLE_EXECUTABLE_FILE;
  app.relaunch(portable ? { execPath: portable } : {});
  app.quit();
});

ipcMain.handle("coach:check", () => checkCoach(getSettingsStore().get()));
ipcMain.handle("ai:models", async () => {
  const current = getSettingsStore().get();
  return current.aiMode === "none" || current.aiMode === "server" ? [] : (await listModels(current.aiMode, current)).models;
});
ipcMain.handle("sauce:check", () => checkSauceServer(getSettingsStore().get().sauceUrl));

function stravaStatus(): StravaStatusMessage {
  const { clientId, clientSecret, account, lastSyncMs, rides } = getStravaStore().get();
  return {
    connected: account !== undefined,
    clientId: account?.clientId ?? clientId,
    hasClientSecret: Boolean(account?.clientSecret ?? clientSecret),
    ...(getStravaStore().unreadable && { unreadable: true as const }),
    ...(account?.athleteName && { athleteName: account.athleteName }),
    ...(account?.weightKg !== undefined && { weightKg: account.weightKg }),
    ...(lastSyncMs !== undefined && { lastSyncMs }),
    rides: rides.length,
    ridesWithPower: rides.filter((r) => r.curve.length > 0).length,
    pending: rides.filter((r) => !r.complete).length,
    recent: rides.slice(0, 8).map((r) => ({
      date: new Date(r.startMs).toISOString(),
      name: r.name,
      distanceKm: r.distanceKm,
      durationMin: r.movingMin,
      ...(r.avgPowerW !== undefined && { avgPowerW: r.avgPowerW }),
      ...(r.avgHr !== undefined && { avgHr: r.avgHr }),
    })),
    ...weekSummary(rides, Date.now()),
  };
}

ipcMain.handle("strava:status", () => stravaStatus());
ipcMain.handle("strava:connect", async (_event, clientId: string, clientSecret: string) => {
  const store = getStravaStore();
  // An empty secret reuses the one saved earlier (the field is never sent back to the screen).
  const secret = clientSecret.trim() || store.get().clientSecret;
  const account = await connectStrava({ clientId, clientSecret: secret, open: (url) => shell.openExternal(url) });
  store.update({ clientId: account.clientId, clientSecret: account.clientSecret, account });
  return stravaStatus();
});
let stravaSyncRun: Promise<StravaSyncResult> | undefined;
let stravaSyncAbort: AbortController | undefined;
let stravaGeneration = 0;
ipcMain.handle("strava:sync", (event) => {
  const store = getStravaStore();
  const account = store.get().account;
  if (!account) return { ok: false, rides: 0, added: 0, pending: 0, rateLimited: false, message: t("Connect Strava first.") };
  if (stravaSyncRun) return stravaSyncRun;
  const win = BrowserWindow.fromWebContents(event.sender);
  const profileDays = getSettingsStore().get().profileDays;
  const generation = stravaGeneration;
  const controller = new AbortController();
  const isCurrent = () => generation === stravaGeneration && !controller.signal.aborted;
  stravaSyncAbort = controller;
  const run = syncStrava({
    account,
    rides: store.get().rides,
    sinceDays: profileDays > 0 ? Math.max(profileDays, 30) : 365,
    signal: controller.signal,
    onAccount: (next) => {
      if (isCurrent()) store.update({ account: next });
    },
    onRides: (rides) => {
      if (isCurrent()) store.update({ rides });
    },
    onProgress: (done, total) => {
      if (isCurrent() && win && !win.isDestroyed()) win.webContents.send("strava:progress", { done, total });
    },
  }).then((result) => {
    if (isCurrent()) {
      if (result.ok) store.update({ lastSyncMs: Date.now() });
      profileCache = undefined;
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("profile:stale");
    }
    return result;
  }).finally(() => {
    if (stravaSyncRun === run) stravaSyncRun = undefined;
    if (stravaSyncAbort === controller) stravaSyncAbort = undefined;
  });
  stravaSyncRun = run;
  return run;
});
async function disconnectStrava(): Promise<{ revoked: boolean }> {
  const store = getStravaStore();
  const account = store.get().account;
  // Cancel any running sync and clear local data before deauthorizing so late responses cannot write it back.
  stravaGeneration += 1;
  stravaSyncAbort?.abort();
  stravaSyncAbort = undefined;
  stravaSyncRun = undefined;
  // The rides read so far are deleted too: Strava data stays only while access is granted.
  store.update({ account: undefined, rides: [], lastSyncMs: undefined });
  profileCache = undefined;
  return { revoked: account === undefined || (await revokeAccess(account)) };
}
ipcMain.handle("strava:disconnect", async () => {
  const { revoked } = await disconnectStrava();
  return { ...stravaStatus(), revoked };
});

ipcMain.handle("whisper:status", (_event, options?: { recheck?: boolean }) => voiceInput.status({ recheck: options?.recheck === true }));
ipcMain.handle("whisper:transcribe", (_event, wav: Uint8Array) => voiceInput.transcribe(wav));
ipcMain.handle("whisper:download", () => voiceInput.download());

/**
 * The sherpa-onnx native addon that runs the neural voice: shipped in the app's resources by electron-builder
 * (see scripts/fetch-tts-runtime.mjs), or from node_modules in development. Undefined on a system without one.
 */
function sherpaAddonPath(): string | undefined {
  const target = `${process.platform === "win32" ? "win" : process.platform}-${process.arch}`;
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, "tts-runtime", "sherpa-onnx.node")]
    : [path.join(app.getAppPath(), "node_modules", `sherpa-onnx-${target}`, "sherpa-onnx.node")];
  return candidates.find((file) => fs.existsSync(file));
}

/** Runs a voice worker in an Electron utility process (a crash there cannot take the app down). */
function forkVoiceWorker<Request = WorkerRequest, Reply = WorkerReply>(entry = "neuralVoiceWorker.js", args: string[] = []): WorkerHandle<Request, Reply> {
  const child = utilityProcess.fork(path.join(import.meta.dirname, entry), args, { serviceName: "Borduro voice" });
  return {
    postMessage: (message) => child.postMessage(message),
    onMessage: (callback) => child.on("message", (message: Reply) => callback(message)),
    onExit: (callback) => child.on("exit", callback),
    kill: () => {
      child.kill();
    },
  };
}

const voicesDir = path.join(app.getPath("userData"), "voices");
const runtime = app.isPackaged
  ? path.join(process.resourcesPath, "tts-runtime", "pocket")
  : path.resolve(import.meta.dirname, "../../node_modules/onnxruntime-node");
const pocketRuntime = fs.existsSync(path.join(runtime, "bin", "napi-v6", process.platform, process.arch, "onnxruntime_binding.node")) ? runtime : undefined;
const voiceWorkerSlot = {};
const pocket = new NeuralVoiceService({
  slot: voiceWorkerSlot,
  engine: "pocket",
  modelDir: voicesDir,
  addonPath: pocketRuntime,
  fork: () => forkVoiceWorker("pocketVoiceWorker.js"),
  onStatus: broadcastVoiceStatus,
});

const sendToWindows = (channel: string, value: unknown) => {
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(channel, value);
};
const screenTrial = new ScreenTrial(path.join(app.getPath("userData"), "screen-tests"));
const screenPermission = () => process.platform !== "darwin" || systemPreferences.getMediaAccessStatus("screen") === "granted";
const gameIcons = new GameIcons({
  dir: path.join(app.getPath("userData"), "app-icons"),
  platform: process.platform,
  appDirs: ["/Applications", path.join(app.getPath("home"), "Applications")],
  iconOf: async (file) => {
    if (process.platform === "darwin") return macAppIcon(file);
    const icon = await app.getFileIcon(file, { size: "normal" });
    if (icon.isEmpty()) return undefined;
    // The sharpest version the system gives.
    return icon.toPNG({ scaleFactor: Math.max(1, ...icon.getScaleFactors()) });
  },
  pathOf: windowsProgramPath,
  onChange: (icons) => sendToWindows("game:icons-changed", icons),
});
ipcMain.handle("game:icons", () => gameIcons.urls);
let raceWindow = false;
/** A distance of Zwift older than this does not say that its rider moves now. */
const ZWIFT_MOVING_MS = 15_000;
const screenReader = new ScreenReader({
  modelDir: path.join(app.getPath("userData"), "screen-reader", SCREEN_MODEL.id),
  // The ONNX Runtime shipped for the Pocket voice also runs this reader.
  addonPath: pocketRuntime,
  enabled: () => getSettingsStore().get().readGameScreen,
  pictures: () => getSettingsStore().get().screenTrial,
  programs: async () => {
    const programs = await listPrograms();
    if (programs) void gameIcons.see(programs);
    return programs;
  },
  zwift: () => {
    const p = lastGameProgress?.progress;
    const now = Date.now();
    return {
      // Zwift silent, its distance moves on by itself for a while: that is not a rider moving.
      moving: p !== undefined && !p.saved && !p.estimated && p.speedKmh > 0 && now - p.lastSampleMs < ZWIFT_MOVING_MS,
      open: lastZwiftRoute?.riding === true && now - lastZwiftRoute.logMtimeMs < ZWIFT_LOG_FRESH_MS,
    };
  },
  // Titles only: no picture of the other windows is taken.
  windows: () => desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 0, height: 0 } }),
  permitted: screenPermission,
  fork: (): ScreenWorkerHandle => {
    const child = utilityProcess.fork(path.join(import.meta.dirname, "screenWorker.js"), [], { serviceName: "Borduro screen reader" });
    return {
      postMessage: (message) => child.postMessage(message),
      onMessage: (callback) => child.on("message", (message: ScreenWorkerReply) => callback(message)),
      onExit: (callback) => child.on("exit", callback),
      kill: () => {
        child.kill();
      },
    };
  },
  onStatus: (status) => sendToWindows("screen:status-changed", status),
  onCapture: (request) => {
    // The game covers Borduro's window: the capture must go on at its pace all the same.
    for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.setBackgroundThrottling(!raceWindow && !request);
    sendToWindows("screen:capture", request);
  },
  onReading: (reading) => sendToWindows("screen:reading", reading),
  onRead: (frame, read, kept) => screenTrial.add(frame, read, kept),
});

ipcMain.handle("screen:status", () => ({
  ...screenReader.status(),
  ...(screenReader.request && { capture: screenReader.request }),
  ...(screenReader.last && { reading: screenReader.last }),
}));
ipcMain.handle("screen:download", () => screenReader.download());
ipcMain.handle("screen:allow", async (_event, step: unknown) => {
  if (step === "settings") await shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
  // Asking for the windows is what makes macOS show its question. The settings must not open at the same time:
  // their window would hide the question.
  else await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 0, height: 0 } }).catch(() => []);
  await screenReader.tick();
});
ipcMain.on("screen:frame", (_event, frame: ScreenFrame) => {
  const { width, height, data } = frame;
  if (!(data instanceof Uint8Array) || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 32 || height < 32 || data.length !== width * height * 4) return;
  screenReader.frame(frame);
});
ipcMain.on("screen:ended", () => screenReader.captureEnded());
ipcMain.handle("screen:show-trials", async () => {
  await screenTrial.flush();
  await fs.promises.mkdir(screenTrial.folder, { recursive: true });
  await shell.openPath(screenTrial.folder);
});
// Written by scripts/licenses.mjs when the app is packaged; from the sources, the folder holds only the texts kept there.
ipcMain.handle("app:show-licenses", async () => {
  await shell.openPath(path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), "licenses"));
});

function voiceStatus(): VoiceStatus {
  return {
    models: { supertonic: neuralVoice.modelStatus("supertonic"), "pocket-fr": pocket.modelStatus("pocket-fr"), "pocket-en": pocket.modelStatus("pocket-en") },
    engines: { supertonic: neuralVoice.engineStatus(), pocket: pocket.engineStatus() },
  };
}

function broadcastVoiceStatus(): void {
  const status = voiceStatus();
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send("voice:status-changed", status);
}

async function refreshVoices() {
  await Promise.all([neuralVoice.refresh(), pocket.refresh()]);
  return voiceStatus();
}

const neuralVoice = new NeuralVoiceService({
  slot: voiceWorkerSlot,
  modelDir: modelDir(voicesDir, NEURAL_MODEL),
  addonPath: sherpaAddonPath(),
  fork: forkVoiceWorker,
  onStatus: (status) => {
    broadcastVoiceStatus();
    if (status.model === "ready") pruneOtherVoiceModels();
  },
});

let otherVoiceModelsPruned = false;
/** Once the current model is on disk, the folders of earlier models (another id under voices/) are dead weight. */
function pruneOtherVoiceModels(): void {
  if (otherVoiceModelsPruned) return;
  otherVoiceModelsPruned = true;
  void fs.promises
    .readdir(voicesDir)
    .then((names) => Promise.all(names.filter((name) => !Object.values(NEURAL_MODELS).some((spec) => name === spec.id)).map((name) => fs.promises.rm(path.join(voicesDir, name), { recursive: true, force: true }))))
    .catch(() => undefined);
}
void refreshVoices();

ipcMain.handle("voice:status", refreshVoices);
const engines = { supertonic: neuralVoice, pocket };
ipcMain.handle("voice:download", async (_event, id = "neural:M4") => {
  const voice = findVoice(id);
  if (voice) await engines[voice.engine].download(voice.model);
  return voiceStatus();
});
ipcMain.handle("voice:reset", (_event, id = "neural:M4") => {
  const voice = findVoice(id);
  if (voice) engines[voice.engine].resetEngine();
  return voiceStatus();
});
ipcMain.on("voice:prepare", (_event, id = "neural:M4") => {
  const voice = findVoice(id);
  if (voice) engines[voice.engine].prepare(voice.id);
});

const streams = new Map<string, AbortController>();
ipcMain.on("voice:cancel", ({ sender }, id: number) => streams.get(`${sender.id}:${id}`)?.abort());
ipcMain.handle("voice:synthesize", async ({ sender }, request: NeuralSynthesisRequest, id?: number) => {
  const voice = findVoice(request?.voice);
  if (!voice || typeof request.text !== "string" || !isLanguage(request.language)) {
    return { ok: false, error: t("Invalid request.") };
  }
  if (!Number.isSafeInteger(id)) return { ok: false, error: t("Invalid request.") };
  const key = `${sender.id}:${id}`;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  streams.set(key, controller);
  sender.once("destroyed", cancel);
  try {
    return await engines[voice.engine].synthesize(request, samples => {
      if (!sender.isDestroyed()) sender.send(`voice:chunk:${id}`, samples);
    }, controller.signal);
  } finally {
    streams.delete(key);
    sender.removeListener("destroyed", cancel);
  }
});

ipcMain.on("window:mode", (event, mode: WindowMode) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win) setWindowMode(win, mode);
});

function setWindowMode(win: BrowserWindow, mode: WindowMode): void {
  const race = mode === "race";
  if (race) {
    racePowerBlocker.start();
    globalShortcut.unregisterAll();
    const failed = registerShortcuts(raceShortcuts(win), shortcutHost);
    if (failed.length > 0 && !win.isDestroyed()) win.webContents.send("shortcut:warning", failed);
  } else {
    racePowerBlocker.stop();
    globalShortcut.unregisterAll();
  }
  // During a race, keep sensor reconnect timers and alert intervals running while the window is hidden.
  if (race !== raceWindow) voiceInput.race(race);
  raceWindow = race;
  win.webContents.setBackgroundThrottling(!race && !screenReader.capturing);
  win.setAlwaysOnTop(race, alwaysOnTopLevel());
  if (process.platform === "darwin") {
    win.setVisibleOnAllWorkspaces(race, { visibleOnFullScreen: true });
  }
  if (race) raceWindows.get(win)?.enter();
  else raceWindows.get(win)?.leave();
}

/**
 * Can this key be held during the race? Tried for real outside a race (registered, then released at once); during a
 * race the race window already holds the rider's keys.
 */
ipcMain.handle("shortcut:check", (_event, accelerator: string): { ok: boolean; problem?: ShortcutProblem } => {
  const problem = remoteKeyProblem(accelerator, process.platform);
  if (problem) return { ok: false, problem };
  if (globalShortcut.isRegistered(accelerator)) return { ok: true };
  try {
    if (!globalShortcut.register(accelerator, () => undefined)) return { ok: false, problem: refusalReason(accelerator, shortcutHost) };
  } catch {
    return { ok: false, problem: "invalid" };
  }
  globalShortcut.unregister(accelerator);
  return { ok: true };
});
/** macOS: shows the system prompt that leads to Privacy & Security › Accessibility; true once the app is trusted. */
ipcMain.handle("shortcut:allow-media-keys", () => process.platform !== "darwin" || systemPreferences.isTrustedAccessibilityClient(true));

ipcMain.on("window:race-expanded", (event, expanded: boolean) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win) raceWindows.get(win)?.widen(expanded);
});

ipcMain.on("window:theme", (event, theme: "system" | "light" | "dark") => {
  nativeTheme.themeSource = theme;
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) {
    win.setBackgroundColor(windowBackground());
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

void app.whenReady().then(async () => {
  if (!firstInstance) return;
  setLanguage(languageFromLocale(app.getLocale()));
  const notErased = await eraseIfRequested(app.getPath("userData"), legacyUserData);
  if (notErased?.length) {
    dialog.showErrorBox("Borduro", `${t("Some of your data could not be erased. Close the programs that use these files, then delete them yourself:")}\n\n${notErased.join("\n")}`);
  }
  void removeLeftRecordings();
  await removeUnfinishedWrites([app.getPath("userData"), raceDir(), importedFitsDir()]);
  try {
    await loadStores();
  } catch (error) {
    console.error("Settings not read:", error);
    dialog.showErrorBox("Borduro", t("Borduro could not read its settings: {error}", { error: fileProblem(error) ?? t("unknown error") }));
    app.quit();
    return;
  }
  setMenu();
  createWindow();
  // Loads the speech model and compiles the GPU shaders once, away from the first voice question.
  if (!process.env.COACH_USER_DATA) setTimeout(() => void voiceInput.warmUp(), 5000);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// Settings, the sensor log, the journal and the race in progress are written in the background: let them finish before quitting.
let savedBeforeQuit = false;
app.on("before-quit", (event) => {
  if (savedBeforeQuit || !(settingsStore?.saving || stravaStore?.saving || sensorLog?.pending || hasPendingRaces() || raceInProgress?.saving)) return;
  event.preventDefault();
  void Promise.all([
    settingsStore?.flush(),
    stravaStore?.flush(),
    sensorLog?.flush(),
    flushRaces(),
    raceInProgress?.flush(),
  ]).finally(() => {
    savedBeforeQuit = true;
    app.quit();
  });
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  neuralVoice.dispose();
  pocket.dispose();
  parakeet.stop();
  stopRivals?.();
  screenReader.stop();
  racePowerBlocker.stop();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
