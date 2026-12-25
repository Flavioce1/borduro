import fs from "node:fs";
import path from "node:path";
import type { Language } from "../shared/i18n";
import { sameOrigin } from "../shared/address";
import { normalizeSettings, PUBLIC_TOKEN, SECRET_ADDRESS, SECRET_FIELDS, withMaskedKeys, type Settings } from "../shared/settings";
import { writeFileAtomic } from "./raceJournal";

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
 * Empty fields present in `sealed` keep their original unreadable value until the user replaces them.
 */
export async function sealSecrets<T extends object>(
  record: T,
  keys: readonly (keyof T & string)[],
  codec?: SecretCodec,
  sealed?: Readonly<Record<string, string>>,
): Promise<T> {
  const available = (await codec?.isAvailable()) ?? false;
  const copy = { ...record } as Record<string, unknown>;
  let changed = false;
  for (const key of keys) {
    const value = copy[key];
    if (typeof value === "string" && !value && sealed?.[key]) {
      copy[key] = sealed[key];
      changed = true;
      continue;
    }
    if (!available || typeof value !== "string" || !value) continue;
    try {
      copy[key] = `${ENC_PREFIX}${await codec!.encrypt(value)}`;
      changed = true;
    } catch {
      // Keep the plain value if encryption fails.
    }
  }
  return changed ? (copy as T) : record;
}

/**
 * Decrypts the listed fields of a raw JSON object read from disk. A value that cannot be decrypted (no keychain,
 * or a keychain entry that was refused or failed) becomes "" in memory, and its original sealed string is returned
 * in `sealed` so the next save writes it back unchanged.
 * `reseal` is true when a value should be written again: still in plain text, or encrypted with an old key.
 */
export async function openSecrets(
  raw: unknown,
  keys: readonly string[],
  codec?: SecretCodec,
): Promise<{ value: unknown; reseal: boolean; sealed: Record<string, string> }> {
  if (typeof raw !== "object" || raw === null) return { value: raw, reseal: false, sealed: {} };
  const obj = { ...(raw as Record<string, unknown>) };
  const available = (await codec?.isAvailable()) ?? false;
  const sealed: Record<string, string> = {};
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
      sealed[key] = value;
      continue;
    }
    try {
      const opened = await codec!.decrypt(value.slice(ENC_PREFIX.length));
      obj[key] = opened.text;
      reseal ||= opened.reseal;
    } catch {
      obj[key] = "";
      sealed[key] = value;
    }
  }
  return { value: obj, reseal, sealed };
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
    /** The file holds something the app could not read: it is renamed, never written over. */
    private setAside = false,
  ) {}

  schedule(): void {
    this.pending++;
    this.queue = this.queue
      .then(async () => {
        if (this.pending > 1) return; // a newer write follows and will carry the latest state
        const text = await this.render();
        if (this.setAside) {
          await fs.promises.rename(this.file, `${this.file}.damaged`).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== "ENOENT") throw error; // the rider may have removed it since
          });
          this.setAside = false;
        }
        await writeFileAtomic(this.file, text, { mode: 0o600 });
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

/** The fields to encrypt. The simulated server's token is public: encrypted, it could be reported as a lost key. */
const secretsIn = (settings: unknown) =>
  SECRET_FIELDS.filter((key) => (settings as Partial<Settings> | null | undefined)?.[key] !== PUBLIC_TOKEN);

/** Reads and writes the settings in a small JSON file in the app's data folder. */
export class SettingsStore {
  private readonly writer: BackgroundWriter;

  private constructor(
    file: string,
    private current: Settings,
    private readonly secret: SecretCodec | undefined,
    /** Language used when the file has none (the system language). */
    private readonly systemLanguage: Language | undefined,
    /** Sealed values that could not be opened on load; written back until the user replaces them. */
    private readonly sealed: Record<string, string>,
    unreadable: boolean,
  ) {
    this.writer = new BackgroundWriter(
      file,
      async () => JSON.stringify(await sealSecrets(this.current, secretsIn(this.current), this.secret, this.sealed), null, 2),
      unreadable,
    );
  }

  /** Reads the file once; the keychain is only reachable asynchronously. */
  static async load(file: string, secret?: SecretCodec, systemLanguage?: Language): Promise<SettingsStore> {
    let raw: unknown;
    let unreadable = false;
    try {
      // Some settings are only set by editing the file, and Windows editors may start it with a byte order mark.
      raw = JSON.parse((await fs.promises.readFile(file, "utf8")).replace(/^\uFEFF/, ""));
    } catch (error) {
      // First launch, a typo or a file held by another program: default settings.
      unreadable = (error as NodeJS.ErrnoException).code !== "ENOENT";
      if (unreadable) console.error("Could not read the settings:", error);
    }
    const opened = await openSecrets(raw, secretsIn(raw), secret);
    const store = new SettingsStore(file, normalizeSettings(opened.value, systemLanguage), secret, systemLanguage, opened.sealed, unreadable);
    if (opened.reseal) store.writer.schedule();
    return store;
  }

  get(): Settings {
    return this.current;
  }

  /** What the interface gets: masks instead of the keys, and the names of the saved keys that cannot be decrypted. */
  shown(): Settings {
    const unreadableKeys = SECRET_FIELDS.filter((key) => this.sealed[key]);
    return { ...withMaskedKeys(this.current), ...(unreadableKeys.length > 0 && { unreadableKeys }) };
  }

  /** Applies the change at once; the file is written in the background (see `flush`). */
  update(patch: Partial<Settings>): Settings {
    const before = this.current;
    this.current = normalizeSettings({ ...before, ...patch }, this.systemLanguage);
    // A key saved for one address must not be sent to another: without a new one, it is forgotten.
    for (const key of ["token", "openaiKey"] as const) {
      const address = SECRET_ADDRESS[key];
      if (patch[key] || before[address] === this.current[address] || sameOrigin(before[address], this.current[address])) continue;
      if (this.current[key] !== PUBLIC_TOKEN) this.current = { ...this.current, [key]: "" };
      delete this.sealed[key];
    }
    for (const key of SECRET_FIELDS) {
      if (this.current[key]) delete this.sealed[key];
    }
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
