import fs from "node:fs";
import path from "node:path";
import { normalizeSettings, type Settings } from "../shared/settings";

/** Lit et ecrit les reglages dans un petit fichier JSON du dossier de l'application. */
export class SettingsStore {
  private current: Settings;

  constructor(private readonly file: string) {
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      raw = undefined; // premier lancement ou fichier abime : reglages par defaut
    }
    this.current = normalizeSettings(raw);
  }

  get(): Settings {
    return this.current;
  }

  update(patch: Partial<Settings>): Settings {
    this.current = normalizeSettings({ ...this.current, ...patch });
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.current, null, 2));
    return this.current;
  }
}
