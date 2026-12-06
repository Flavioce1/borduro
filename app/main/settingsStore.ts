import fs from "node:fs";
import path from "node:path";
import type { Language } from "../shared/i18n";
import { normalizeSettings, type Settings } from "../shared/settings";

export interface SecretCodec {
  isAvailable(): boolean;
  encrypt(plain: string): string;
  decrypt(encoded: string): string;
}

const ENC_PREFIX = "enc:";

/**
 * Returns a copy of `record` where each listed string field is encrypted with the system keychain
 * (Electron safeStorage) and marked with the `enc:` prefix. Without a keychain the values stay in plain text,
 * so the app keeps working (e.g. Linux without a secret service); the file itself is written with mode 600.
 */
export function sealSecrets<T extends object>(record: T, keys: readonly (keyof T & string)[], codec?: SecretCodec): T {
  if (!codec?.isAvailable()) return record;
  const copy = { ...record } as Record<string, unknown>;
  for (const key of keys) {
    const value = copy[key];
    if (typeof value !== "string" || !value) continue;
    try {
      copy[key] = `${ENC_PREFIX}${codec.encrypt(value)}`;
    } catch {
      // Keep the plain value if encryption fails.
    }
  }
  return copy as T;
}

/**
 * Decrypts the listed fields of a raw JSON object read from disk. A value that cannot be decrypted (no keychain,
 * or a keychain entry from another installation) becomes "": the user enters that secret again.
 */
export function openSecrets(raw: unknown, keys: readonly string[], codec?: SecretCodec): unknown {
  if (typeof raw !== "object" || raw === null) return raw;
  const obj = { ...(raw as Record<string, unknown>) };
  for (const key of keys) {
    const value = obj[key];
    if (typeof value !== "string" || !value.startsWith(ENC_PREFIX)) continue;
    if (!codec?.isAvailable()) {
      obj[key] = "";
      continue;
    }
    try {
      obj[key] = codec.decrypt(value.slice(ENC_PREFIX.length));
    } catch {
      obj[key] = "";
    }
  }
  return obj;
}

/** Settings fields encrypted at rest. */
const SECRET_SETTINGS = ["token"] as const satisfies readonly (keyof Settings)[];

/** Reads and writes the settings in a small JSON file in the app's data folder. */
export class SettingsStore {
  private current: Settings;

  constructor(
    private readonly file: string,
    private readonly secret?: SecretCodec,
    /** Language used when the file has none (the system language). */
    private readonly systemLanguage?: Language,
  ) {
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      raw = undefined; // first launch or corrupted file: default settings
    }
    this.current = normalizeSettings(openSecrets(raw, SECRET_SETTINGS, this.secret), this.systemLanguage);
  }

  get(): Settings {
    return this.current;
  }

  update(patch: Partial<Settings>): Settings {
    this.current = normalizeSettings({ ...this.current, ...patch }, this.systemLanguage);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const persisted = sealSecrets(this.current, SECRET_SETTINGS, this.secret);
    fs.writeFileSync(this.file, JSON.stringify(persisted, null, 2), { mode: 0o600 });
    return this.current;
  }
}
