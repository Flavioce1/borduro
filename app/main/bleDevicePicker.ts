import type { BleDeviceChoice } from "../shared/api";
import { LANGUAGES, t } from "../shared/i18n";
import type { RememberedDevice, Settings } from "../shared/settings";

export type BleKind = "power" | "hr";

export interface RawBleDevice {
  deviceId: string;
  deviceName: string;
}

export interface SavedBleDevice {
  kind: BleKind;
  device: RememberedDevice;
}

export type BleSelectResult =
  | { matched: true; saved: SavedBleDevice | undefined }
  | { matched: false; devices: BleDeviceChoice[] };

interface PendingChoice {
  kind: BleKind | undefined;
  devices: BleDeviceChoice[];
  callback: (deviceId: string) => void;
}

/** A device heard before its name: Chromium lists its address, after a few words in the language of the system. */
const ADDRESS_ONLY = /\((?:[0-9a-f]{2}:){5}[0-9a-f]{2}\)$/i;

function shownName(name: string): string {
  const address = ADDRESS_ONLY.exec(name)?.[0];
  if (address) return `${t("Unnamed sensor")} ${address}`;
  return name.trim() ? name : t("Unnamed sensor");
}

function isRealDeviceName(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length > 0 && !LANGUAGES.some((l) => trimmed === t("Unnamed sensor", undefined, l.code));
}

/**
 * Matches a remembered sensor against the devices reported by Web Bluetooth.
 * Matches by id first; falls back to name only when the saved name is a real advertised name
 * (not empty or the unnamed placeholder) and exactly one candidate has it.
 */
export function matchKnownDevice(
  candidates: readonly BleDeviceChoice[],
  known: RememberedDevice | undefined,
): BleDeviceChoice | undefined {
  if (!known) return undefined;
  const byId = candidates.find((d) => d.id === known.id);
  if (byId) return byId;
  if (!isRealDeviceName(known.name)) return undefined;
  const byName = candidates.filter((d) => d.name === known.name);
  return byName.length === 1 ? byName[0] : undefined;
}

/** Tracks the active Web Bluetooth chooser so its kind stays bound to the request that opened it. */
export class BleDevicePicker {
  private expectedKind: BleKind | undefined;
  private pending: PendingChoice | undefined;

  /**
   * Records the kind for the next chooser. A chooser still pending belongs to a request Electron
   * dropped without calling back (adapter off, renderer reload), so it is cancelled.
   */
  expect(kind: BleKind): void {
    this.pending?.callback("");
    this.pending = undefined;
    this.expectedKind = kind;
  }

  select(
    rawDevices: readonly RawBleDevice[],
    callback: (deviceId: string) => void,
    knownDevices: Settings["devices"],
  ): BleSelectResult {
    const devices = rawDevices.map((d) => ({ id: d.deviceId, name: shownName(d.deviceName) }));
    if (this.pending) {
      this.pending.devices = devices;
      this.pending.callback = callback;
    } else {
      this.pending = { kind: this.expectedKind, devices, callback };
      this.expectedKind = undefined;
    }
    const known = this.pending.kind ? knownDevices[this.pending.kind] : undefined;
    const match = matchKnownDevice(devices, known);
    if (match) {
      return { matched: true, saved: this.choose(match.id) };
    }
    return { matched: false, devices };
  }

  choose(id: string): SavedBleDevice | undefined {
    const pending = this.pending;
    if (!pending) return undefined;
    this.pending = undefined;
    const device = pending.devices.find((d) => d.id === id);
    pending.callback(id);
    return device && pending.kind ? { kind: pending.kind, device } : undefined;
  }

  reset(): void {
    this.pending = undefined;
    this.expectedKind = undefined;
  }
}
