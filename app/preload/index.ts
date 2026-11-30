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
  onGameProgress: (cb) => listen<GameProgressMessage>("game:progress", cb),
  setAlwaysOnTop: (on) => ipcRenderer.send("window:always-on-top", on),
  platform: process.platform,
};

contextBridge.exposeInMainWorld("coach", api);
