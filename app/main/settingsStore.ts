import fs from "node:fs";
import path from "node:path";
import { normalizeSettings, type Settings } from "../shared/settings";

export interface SecretCodec {
  isAvailable(): boolean;
  encrypt(plain: string): string;
  decrypt(encoded: string): string;
}

const ENC_PREFIX = "enc:";

/** Lit et ecrit les reglages dans un petit fichier JSON du dossier de l'application. */
export class SettingsStore {
  private current: Settings;

  constructor(
    private readonly file: string,
    private readonly secret?: SecretCodec,
  ) {
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      raw = undefined; // premier lancement ou fichier abime : reglages par defaut
    }
    this.current = normalizeSettings(this.decodeToken(raw));
  }

  get(): Settings {
    return this.current;
  }

  update(patch: Partial<Settings>): Settings {
    this.current = normalizeSettings({ ...this.current, ...patch });
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const persisted = this.encodeForDisk(this.current);
    fs.writeFileSync(this.file, JSON.stringify(persisted, null, 2), { mode: 0o600 });
    return this.current;
  }

  private decodeToken(raw: unknown): unknown {
    if (typeof raw !== "object" || raw === null) return raw;
    const obj = { ...(raw as Record<string, unknown>) };
    for (const key of ["token", "stravaToken"] as const) {
      if (typeof obj[key] === "string" && (obj[key] as string).startsWith(ENC_PREFIX)) {
        if (this.secret?.isAvailable()) {
          try {
            obj[key] = this.secret.decrypt((obj[key] as string).slice(ENC_PREFIX.length));
          } catch {
            obj[key] = "";
          }
        } else {
          obj[key] = "";
        }
      }
    }
    return obj;
  }

  private encodeForDisk(settings: Settings): Settings {
    if (!this.secret?.isAvailable()) return settings;
    const copy = { ...settings };
    for (const key of ["token", "stravaToken"] as const) {
      if (!copy[key]) continue;
      try {
        copy[key] = `${ENC_PREFIX}${this.secret.encrypt(copy[key])}`;
      } catch {
        // Garde la valeur si le chiffrement echoue.
      }
    }
    return copy;
  }
}
