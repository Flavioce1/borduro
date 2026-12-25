import { contextBridge, ipcRenderer } from "electron";
import type { RivalsSnapshot } from "../../src/rivals/types";
import type { BleDeviceChoice, CoachApi, CourseMessage, GameProgressMessage, WhisperStatusMessage } from "../shared/api";
import type { VoiceStatus } from "../shared/neuralVoice";
import type { GameIconUrls, ScreenCaptureRequest, ScreenReading, ScreenStatus } from "../shared/screen";
import type { ShortcutFailure } from "../shared/shortcuts";

/** Subscribes a callback to a channel and returns an unsubscribe function. */
function listen<T>(channel: string, callback: (value: T) => void): () => void {
  const handler = (_event: unknown, value: T) => callback(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

let nextStream = 0;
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
  saveImage: (png, name) => ipcRenderer.invoke("image:save", png, name),
  copyImage: (png) => ipcRenderer.invoke("image:copy", png),
  backupData: () => ipcRenderer.invoke("data:backup"),
  restoreData: () => ipcRenderer.invoke("data:restore"),
  eraseData: () => ipcRenderer.invoke("data:erase"),
  onGameProgress: (cb) => listen<GameProgressMessage>("game:progress", cb),
  gameIcons: () => ipcRenderer.invoke("game:icons"),
  onGameIcons: (cb) => listen<GameIconUrls>("game:icons-changed", cb),
  screenStatus: () => ipcRenderer.invoke("screen:status"),
  onScreenStatus: (cb) => listen<ScreenStatus>("screen:status-changed", cb),
  downloadScreenReader: () => ipcRenderer.invoke("screen:download"),
  allowScreenReading: (step) => ipcRenderer.invoke("screen:allow", step),
  onScreenCapture: (cb) => listen<ScreenCaptureRequest | undefined>("screen:capture", cb),
  sendScreenFrame: (frame) => ipcRenderer.send("screen:frame", frame),
  screenCaptureEnded: () => ipcRenderer.send("screen:ended"),
  onScreenReading: (cb) => listen<ScreenReading>("screen:reading", cb),
  showScreenTrials: () => ipcRenderer.invoke("screen:show-trials"),
  showLicenses: () => ipcRenderer.invoke("app:show-licenses"),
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
  downloadWhisperModel: () => ipcRenderer.invoke("whisper:download"),
  onWhisperStatus: (cb) => listen<WhisperStatusMessage>("whisper:status", cb),
  neuralVoiceStatus: () => ipcRenderer.invoke("voice:status"),
  onNeuralVoiceStatus: (cb) => listen<VoiceStatus>("voice:status-changed", cb),
  downloadNeuralVoice: (voice) => ipcRenderer.invoke("voice:download", voice),
  resetNeuralVoice: (voice) => ipcRenderer.invoke("voice:reset", voice),
  prepareNeuralVoice: (voice) => ipcRenderer.send("voice:prepare", voice),
  streamNeural: (request, chunk, end) => {
    const id = ++nextStream;
    const off = listen<Float32Array>(`voice:chunk:${id}`, chunk);
    let stopped = false;
    const finish = (error?: string) => {
      off();
      if (!stopped) end(error);
      stopped = true;
    };
    ipcRenderer.invoke("voice:synthesize", request, id).then(
      result => finish(result.ok ? undefined : result.error),
      error => finish(String(error)),
    );
    return () => {
      if (stopped) return;
      stopped = true;
      off();
      ipcRenderer.send("voice:cancel", id);
    };
  },
  synthesizeNeural: (request, registerCancel) => {
    const id = ++nextStream;
    const result = ipcRenderer.invoke("voice:synthesize", request, id);
    registerCancel?.(() => ipcRenderer.send("voice:cancel", id));
    return result;
  },
  platform: process.platform,
  language: ipcRenderer.sendSync("settings:language"),
};

contextBridge.exposeInMainWorld("coach", api);
