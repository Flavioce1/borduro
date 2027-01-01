import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { App } from "../../app/renderer/src/App";
import { disconnect } from "../../app/renderer/src/race/liveSensors";
import type { CoachApi, FitImportResult, ProfileMessage, RaceInProgress, RaceJournal, StravaStatusMessage } from "../../app/shared/api";
import { normalizeSettings, withMaskedKeys, withoutKeyMasks, type Settings } from "../../app/shared/settings";
import { bluetooth, SENSOR_NAMES, sensors } from "./bluetooth";

/** A 70 kg rider with a critical power of 250 W. */
export const PROFILE: Extract<ProfileMessage, { ok: true }> = {
  ok: true,
  curve: [{ windowS: 5, watts: 900 }, { windowS: 60, watts: 450 }, { windowS: 300, watts: 320 }, { windowS: 1200, watts: 270 }],
  model: { cp: 250, wPrime: 20_000 },
  safety: 0.95,
  rides: 12,
  importedRides: 0,
  stravaRides: 0,
  skipped: 0,
  windowDays: 90,
  usedAllHistory: false,
  rider: { cpW: 250, wPrimeKJ: 20, profileRides: 12, weekRides: 2, weekHours: 2, weekKm: 60, monthHours: 8, monthKm: 240 },
  progress: { weeks: [], days: [] },
};

export const STRAVA_OFF: StravaStatusMessage = {
  connected: false, clientId: "", hasClientSecret: false, rides: 0, ridesWithPower: 0, pending: 0, recent: [], weekKm: 0, weekHours: 0,
};

/** What the main process answers after an import: rides added, already there, and refused (one when nothing else). */
export const importOf = (rides: number, known = 0, refused = rides + known > 0 ? 0 : 1): FitImportResult => ({
  imported: Array.from({ length: rides }, (_, i) => ({
    hash: String(i).padStart(64, "0"), startMs: Date.UTC(2026, 2, 14 + i), elapsedS: 3600, hasPower: false, warnings: [], summary: undefined,
  })),
  alreadyImported: Array.from({ length: known }, (_, i) => `known-${i}.fit`),
  refused: Array.from({ length: refused }, (_, i) => ({ file: `damaged-${i}.fit`, reason: "unreadable" })),
});

/** A race already in the history. */
export const race = (changes: Partial<RaceJournal> = {}): RaceJournal => ({
  date: "2026-03-14T18:00:00.000Z",
  source: "sensors",
  raceDistanceM: 23_500,
  summary: { durationS: 3170, avgPower: 218, minBalancePercent: 31, gapS: 0 },
  exchanges: [],
  ...changes,
});

/** The messages the main process sends by itself, by the name of the function that listens to them. */
type Listener = { [K in keyof CoachApi]: K extends `on${string}` ? K : never }[keyof CoachApi];
type MessageOf<K extends Listener> = Parameters<Parameters<CoachApi[K]>[0]>;

/**
 * The main process as the screens see it. It keeps what a real one keeps on disk (settings, races), with the same
 * validation of the settings; `answers` replaces any of its replies.
 */
export function fakeDesktop(saved: Partial<Settings> = {}, answers: Partial<CoachApi> = {}) {
  let settings = normalizeSettings({ setupDone: true, voiceEnabled: false, sfxEnabled: false, ...saved });
  const races: RaceJournal[] = [];
  const autosaves: RaceInProgress[] = [];
  const listeners = new Map<Listener, Set<(...message: never[]) => void>>();
  const listen = <K extends Listener>(name: K) => (callback: (...message: never[]) => void) => {
    const all = listeners.get(name) ?? new Set();
    listeners.set(name, all.add(callback));
    return () => void all.delete(callback);
  };
  const nothing = () => undefined;

  const coach: CoachApi = {
    platform: "darwin",
    language: settings.language,
    onBleDevices: listen("onBleDevices"),
    onShortcutAsk: listen("onShortcutAsk"),
    onShortcutVoice: listen("onShortcutVoice"),
    onShortcutWarning: listen("onShortcutWarning"),
    onCoachDelta: listen("onCoachDelta"),
    onGameProgress: listen("onGameProgress"),
    onGameStatus: listen("onGameStatus"),
    onRivals: listen("onRivals"),
    onCourse: listen("onCourse"),
    onZwiftRoute: listen("onZwiftRoute"),
    onProfileStale: listen("onProfileStale"),
    onStravaSyncProgress: listen("onStravaSyncProgress"),
    onWhisperStatus: listen("onWhisperStatus"),
    onNeuralVoiceStatus: listen("onNeuralVoiceStatus"),
    chooseBleDevice: vi.fn(() => bluetooth.closeList?.()),
    // The real one saves the sensor chosen in the list; here the only one around is chosen at once.
    expectBle: vi.fn((kind: "power" | "hr") => {
      settings = { ...settings, devices: { ...settings.devices, [kind]: { id: `${kind}-1`, name: SENSOR_NAMES[kind] } } };
    }),
    forgetBle: vi.fn((kind: "power" | "hr") => {
      settings = { ...settings, devices: { ...settings.devices, [kind]: undefined } };
    }),
    logSensorEvent: nothing,
    showSensorLog: async () => undefined,
    checkShortcut: async () => ({ ok: true }),
    allowMediaKeys: async () => true,
    saveRace: vi.fn(async (journal: RaceJournal) => {
      const at = races.findIndex((known) => known.date === journal.date);
      if (at >= 0) races[at] = journal;
      else races.unshift(journal);
      return "race.json";
    }),
    listRaces: async () => [...races],
    deleteRace: vi.fn(async (date: string) => races.splice(races.findIndex((known) => known.date === date), 1).length > 0),
    autosaveRace: async (state) => void autosaves.push(state),
    clearRaceInProgress: vi.fn(async () => undefined),
    pendingRace: async () => undefined,
    resumeRace: async () => undefined,
    endPendingRace: vi.fn(async () => undefined),
    exportJournal: async () => undefined,
    saveImage: async () => undefined,
    copyImage: async () => undefined,
    backupData: async () => undefined,
    restoreData: async () => undefined,
    eraseData: async () => undefined,
    gameStatus: async () => ({}),
    showLicenses: vi.fn(async () => undefined),
    getLiveGame: async () => ({}),
    setAlwaysOnTop: nothing,
    setWindowMode: vi.fn(),
    setRaceExpanded: vi.fn(),
    setNativeTheme: nothing,
    getProfile: vi.fn(async (): Promise<ProfileMessage> => PROFILE),
    demoRide: async () => null,
    getSettings: async () => withMaskedKeys(settings),
    setSettings: vi.fn(async (patch: Partial<Settings>) => {
      settings = normalizeSettings({ ...settings, ...withoutKeyMasks(patch) });
      return withMaskedKeys(settings);
    }),
    chooseFolder: async () => undefined,
    importFitFiles: async () => ({ imported: [], alreadyImported: [], refused: [] }),
    setupStatus: async () => ({ activitiesDir: "/Users/rider/Zwift/Activities", exists: true, refused: false, rides: 12 }),
    checkCoach: vi.fn(async () => ({ ok: true, message: "Server reachable, token accepted." })),
    listAiModels: async () => [],
    checkSauce: async () => ({ ok: true, count: 0, message: "Sauce answers." }),
    stravaStatus: async () => STRAVA_OFF,
    connectStrava: vi.fn(async () => STRAVA_OFF),
    syncStrava: async () => ({ ok: true, rides: 0, added: 0, pending: 0, rateLimited: false, message: "" }),
    disconnectStrava: async () => ({ ...STRAVA_OFF, revoked: true }),
    whisperStatus: async () => ({ ready: true, state: "ready", message: "Voice questions ready." }),
    transcribeAudio: async () => ({ ok: false, ms: 0 }),
    downloadWhisperModel: async () => ({ ready: true, state: "ready", message: "Voice questions ready." }),
    // Never answers: the state of the natural voice is shared by the whole window, so by every test of a file.
    neuralVoiceStatus: () => new Promise(nothing),
    downloadNeuralVoice: () => new Promise(nothing),
    resetNeuralVoice: () => new Promise(nothing),
    prepareNeuralVoice: nothing,
    streamNeural: () => nothing,
    synthesizeNeural: async () => ({ ok: false, error: "No voice in the tests" }),
    phrase: vi.fn(async () => ({ error: "No model in the tests", ms: 0 })),
    debrief: vi.fn(async () => ({ ok: false as const, message: "No model in the tests" })),
    ...answers,
  };
  window.coach = coach;

  return {
    coach,
    races,
    /** Every state of the race in progress written to disk, oldest first. */
    autosaves,
    /** The settings on disk. */
    get settings() {
      return settings;
    },
    /** A message from the main process, once the screens have reacted to it. */
    send: <K extends Listener>(name: K, ...message: MessageOf<K>) =>
      act(async () => listeners.get(name)?.forEach((listener) => listener(...(message as never[])))),
  };
}

/** Opens the app and waits for its first screen. */
export async function openApp(saved: Partial<Settings> = {}, answers: Partial<CoachApi> = {}) {
  const desktop = fakeDesktop(saved, answers);
  const rider = userEvent.setup();
  render(<App />);
  await screen.findByRole("heading", { level: 1 });
  // The replies of the main process asked for at the start have all arrived.
  await act(async () => undefined);
  return Object.assign(desktop, { rider });
}

/** Connects the power meter from the screen shown. */
export async function connectPower(rider: ReturnType<typeof userEvent.setup>): Promise<void> {
  await rider.click(screen.getByRole("button", { name: "Connect: Power meter" }));
  await screen.findByText("KICKR · connected");
}

/** A reading of the power meter. */
export const pedal = (watts: number) => act(async () => sensors.power?.onValue("power", watts));

export function disconnectSensors(): void {
  bluetooth.failure = undefined;
  bluetooth.asleep = false;
  if (!window.coach) return;
  disconnect("power");
  disconnect("hr");
}

/** Moves the clock on, without waiting: a second click only confirms half a second after the first. */
export const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
