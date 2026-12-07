import { contextBridge, ipcRenderer } from "electron";
import type { RivalsSnapshot } from "../../src/rivals/types";
import type { BleDeviceChoice, CoachApi, CourseMessage, GameProgressMessage, WhisperStatusMessage } from "../shared/api";
import type { NeuralVoiceStatus } from "../shared/neuralVoice";
import type { ShortcutFailure } from "../shared/shortcuts";

/** Subscribes a callback to a channel and returns an unsubscribe function. */
function listen<T>(channel: string, callback: (value: T) => void): () => void {
  const handler = (_event: unknown, value: T) => callback(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api: CoachApi = {
  onBleDevices: (cb) => listen<BleDeviceChoice[]>("ble:devices", cb),
  chooseBleDevice: (id) => ipcRenderer.send("ble:choose", id),
  expectBle: (kind) => ipcRenderer.send("ble:expect", kind),
  forgetBle: (kind) => ipcRenderer.send("ble:forget", kind),
  logSensorEvent: (event) => ipcRenderer.send("sensorlog:event", event),
  showSensorLog: () => ipcRenderer.invoke("sensorlog:show"),
  onShortcutAsk: (cb) => listen<string>("shortcut:ask", cb),
  onShortcutVoice: (cb) => listen<void>("shortcut:voice", () => cb()),
  onShortcutWarning: (cb) => listen<ShortcutFailure[]>("shortcut:warning", cb),
  checkShortcut: (accelerator) => ipcRenderer.invoke("shortcut:check", accelerator),
  allowMediaKeys: () => ipcRenderer.invoke("shortcut:allow-media-keys"),
  onCoachDelta: (cb) => listen<{ requestId: string; text: string }>("coach:delta", cb),
  saveRace: (journal) => ipcRenderer.invoke("race:save", journal),
  listRaces: () => ipcRenderer.invoke("race:list"),
  deleteRace: (date) => ipcRenderer.invoke("race:delete", date),
  autosaveRace: (state) => ipcRenderer.invoke("race:autosave", state),
  clearRaceInProgress: (date) => ipcRenderer.invoke("race:clear-progress", date),
  pendingRace: () => ipcRenderer.invoke("race:pending"),
  resumeRace: () => ipcRenderer.invoke("race:resume"),
  endPendingRace: (action) => ipcRenderer.invoke("race:end-pending", action),
  exportJournal: (markdown) => ipcRenderer.invoke("journal:export", markdown),
  onGameProgress: (cb) => listen<GameProgressMessage>("game:progress", cb),
  onRivals: (cb) => listen<RivalsSnapshot>("rivals:update", cb),
  onZwiftRoute: (cb) => listen("game:route", cb),
  getLiveGame: () => ipcRenderer.invoke("game:live"),
  onCourse: (cb) => listen<CourseMessage | undefined>("game:course", cb),
  onProfileStale: (cb) => listen<void>("profile:stale", () => cb()),
  setAlwaysOnTop: (on) => ipcRenderer.send("window:always-on-top", on),
  setWindowMode: (mode) => ipcRenderer.send("window:mode", mode),
  setRaceExpanded: (expanded) => ipcRenderer.send("window:race-expanded", expanded),
  setNativeTheme: (theme) => ipcRenderer.send("window:theme", theme),
  getProfile: () => ipcRenderer.invoke("profile:get"),
  demoRide: () => ipcRenderer.invoke("demo:ride"),
  phrase: (request, requestId) => ipcRenderer.invoke("coach:phrase", request, requestId),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setSettings: (patch) => ipcRenderer.invoke("settings:set", patch),
  chooseFolder: () => ipcRenderer.invoke("folder:choose"),
  importFitFiles: () => ipcRenderer.invoke("fits:import"),
  setupStatus: () => ipcRenderer.invoke("setup:status"),
  checkCoach: () => ipcRenderer.invoke("coach:check"),
  listAiModels: () => ipcRenderer.invoke("ai:models"),
  checkSauce: () => ipcRenderer.invoke("sauce:check"),
  stravaStatus: () => ipcRenderer.invoke("strava:status"),
  connectStrava: (clientId, clientSecret) => ipcRenderer.invoke("strava:connect", clientId, clientSecret),
  syncStrava: () => ipcRenderer.invoke("strava:sync"),
  onStravaSyncProgress: (cb) => listen<{ done: number; total: number }>("strava:progress", cb),
  disconnectStrava: () => ipcRenderer.invoke("strava:disconnect"),
  whisperStatus: (options) => ipcRenderer.invoke("whisper:status", options),
  transcribeAudio: (wav) => ipcRenderer.invoke("whisper:transcribe", wav),
  downloadWhisperModel: (options) => ipcRenderer.invoke("whisper:download", options),
  onWhisperStatus: (cb) => listen<WhisperStatusMessage>("whisper:status", cb),
  neuralVoiceStatus: () => ipcRenderer.invoke("voice:status"),
  onNeuralVoiceStatus: (cb) => listen<NeuralVoiceStatus>("voice:status-changed", cb),
  downloadNeuralVoice: () => ipcRenderer.invoke("voice:download"),
  resetNeuralVoice: () => ipcRenderer.invoke("voice:reset"),
  prepareNeuralVoice: () => ipcRenderer.send("voice:prepare"),
  synthesizeNeural: (request) => ipcRenderer.invoke("voice:synthesize", request),
  platform: process.platform,
};

contextBridge.exposeInMainWorld("coach", api);
