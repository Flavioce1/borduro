import { contextBridge, ipcRenderer } from "electron";
import type { BleDeviceChoice, CoachApi, GameProgressMessage } from "../shared/api";

/** Abonne un rappel a un canal et renvoie de quoi se desabonner. */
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
  onShortcutAsk: (cb) => listen<string>("shortcut:ask", cb),
  saveRace: (journal) => ipcRenderer.invoke("race:save", journal),
  onGameProgress: (cb) => listen<GameProgressMessage>("game:progress", cb),
  setAlwaysOnTop: (on) => ipcRenderer.send("window:always-on-top", on),
  setWindowMode: (mode) => ipcRenderer.send("window:mode", mode),
  getProfile: () => ipcRenderer.invoke("profile:get"),
  listRides: () => ipcRenderer.invoke("rides:list"),
  loadRide: (file) => ipcRenderer.invoke("rides:load", file),
  phrase: (request) => ipcRenderer.invoke("coach:phrase", request),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setSettings: (patch) => ipcRenderer.invoke("settings:set", patch),
  chooseFolder: () => ipcRenderer.invoke("folder:choose"),
  setupStatus: () => ipcRenderer.invoke("setup:status"),
  checkServer: () => ipcRenderer.invoke("server:check"),
  platform: process.platform,
};

contextBridge.exposeInMainWorld("coach", api);
