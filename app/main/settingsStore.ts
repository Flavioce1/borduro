import fs from "node:fs";
import path from "node:path";
import type { Language } from "../shared/i18n";
import { normalizeSettings, type Settings } from "../shared/settings";

export interface SecretCodec {
  isAvailable(): Promise<boolean>;
  encrypt(plain: string): Promise<string>;
  /** `reseal`: the keychain key changed since the value was written, so it should be encrypted again. */
  decrypt(encoded: string): Promise<{ text: string; reseal: boolean }>;
}

const ENC_PREFIX = "enc:";

/**
 * Returns a copy of `record` where each listed string field is encrypted with the system keychain
 * (Electron safeStorage) and marked with the `enc:` prefix. Without a keychain the values stay in plain text,
 * so the app keeps working (e.g. Linux without a secret service); the file itself is written with mode 600.
 */
export async function sealSecrets<T extends object>(record: T, keys: readonly (keyof T & string)[], codec?: SecretCodec): Promise<T> {
  if (!(await codec?.isAvailable())) return record;
  const copy = { ...record } as Record<string, unknown>;
  for (const key of keys) {
    const value = copy[key];
    if (typeof value !== "string" || !value) continue;
    try {
      copy[key] = `${ENC_PREFIX}${await codec!.encrypt(value)}`;
    } catch {
      // Keep the plain value if encryption fails.
    }
  }
  return copy as T;
}

/**
 * Decrypts the listed fields of a raw JSON object read from disk. A value that cannot be decrypted (no keychain,
 * or a keychain entry from another installation) becomes "": the user enters that secret again.
 * `reseal` is true when a value should be written again: still in plain text, or encrypted with an old key.
 */
export async function openSecrets(raw: unknown, keys: readonly string[], codec?: SecretCodec): Promise<{ value: unknown; reseal: boolean }> {
  if (typeof raw !== "object" || raw === null) return { value: raw, reseal: false };
  const obj = { ...(raw as Record<string, unknown>) };
  const available = (await codec?.isAvailable()) ?? false;
  let reseal = false;
  for (const key of keys) {
    const value = obj[key];
    if (typeof value !== "string" || !value) continue;
    if (!value.startsWith(ENC_PREFIX)) {
      if (available) reseal = true;
      continue;
    }
    if (!available) {
      obj[key] = "";
      continue;
    }
    try {
      const opened = await codec!.decrypt(value.slice(ENC_PREFIX.length));
      obj[key] = opened.text;
      reseal ||= opened.reseal;
    } catch {
      obj[key] = "";
    }
  }
  return { value: obj, reseal };
}

/**
 * Writes a file in the background, one write at a time and always with the latest content, so that a fast
 * series of updates never lands on disk out of order. `flush()` resolves once everything asked so far is written.
 */
export class BackgroundWriter {
  private queue: Promise<void> = Promise.resolve();
  private pending = 0;

  constructor(
    private readonly file: string,
    /** Builds the text to write, from the state at the time of writing. */
    private readonly render: () => Promise<string>,
  ) {}

  schedule(): void {
    this.pending++;
    this.queue = this.queue
      .then(async () => {
        if (this.pending > 1) return; // a newer write follows and will carry the latest state
        const text = await this.render();
        await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
        await fs.promises.writeFile(this.file, text, { mode: 0o600 });
      })
      .catch((error: unknown) => console.error(`Could not save ${path.basename(this.file)}:`, error))
      .finally(() => {
        this.pending--;
      });
  }

  get busy(): boolean {
    return this.pending > 0;
  }

  flush(): Promise<void> {
    return this.queue;
  }
}

/** Settings fields encrypted at rest. */
const SECRET_SETTINGS = ["token", "anthropicKey", "openaiKey"] as const satisfies readonly (keyof Settings)[];

/** Reads and writes the settings in a small JSON file in the app's data folder. */
export class SettingsStore {
  private readonly writer: BackgroundWriter;

  private constructor(
    file: string,
    private current: Settings,
    private readonly secret: SecretCodec | undefined,
    /** Language used when the file has none (the system language). */
    private readonly systemLanguage: Language | undefined,
  ) {
    this.writer = new BackgroundWriter(file, async () =>
      JSON.stringify(await sealSecrets(this.current, SECRET_SETTINGS, this.secret), null, 2),
    );
  }

  /** Reads the file once; the keychain is only reachable asynchronously. */
  static async load(file: string, secret?: SecretCodec, systemLanguage?: Language): Promise<SettingsStore> {
    let raw: unknown;
    try {
      raw = JSON.parse(await fs.promises.readFile(file, "utf8"));
    } catch {
      raw = undefined; // first launch or corrupted file: default settings
    }
    const opened = await openSecrets(raw, SECRET_SETTINGS, secret);
    const store = new SettingsStore(file, normalizeSettings(opened.value, systemLanguage), secret, systemLanguage);
    if (opened.reseal) store.writer.schedule();
    return store;
  }

  get(): Settings {
    return this.current;
  }

  /** Applies the change at once; the file is written in the background (see `flush`). */
  update(patch: Partial<Settings>): Settings {
    this.current = normalizeSettings({ ...this.current, ...patch }, this.systemLanguage);
    this.writer.schedule();
    return this.current;
  }

  get saving(): boolean {
    return this.writer.busy;
  }

  flush(): Promise<void> {
    return this.writer.flush();
  }
}
