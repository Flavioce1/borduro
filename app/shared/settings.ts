/**
 * App settings, stored on the user's computer.
 * The access token authorizes the app with the Borduro server; it is NOT the model key (which stays on the server).
 * A rider can instead bring their own AI: a model provider's API key, or a model running on this computer.
 */
import type { AthleteProfile } from "../../src/types";
import { readAddress } from "./address";
import { isLanguage, type Language } from "./i18n";
import { canonicalAccelerator, sameShortcut } from "./shortcuts";

export type ThemeMode = "system" | "light" | "dark";

/**
 * Who phrases the coach's answer:
 * - `none`: nobody, the text computed by the code is the answer and nothing leaves the computer (the default);
 * - `server`: the Borduro coach server (it holds the model key);
 * - `anthropic`: Claude, with the rider's own Anthropic API key;
 * - `grok`: Grok, with the rider's own Grok API key;
 * - `openai`: any OpenAI-compatible API (OpenAI, Mistral, Groq, OpenRouter…) with the rider's own key;
 * - `local`: a model running on this computer (Ollama, LM Studio, llama.cpp server), nothing leaves it.
 */
export type AiMode = "none" | "server" | "anthropic" | "grok" | "openai" | "local";
export const AI_MODES: readonly AiMode[] = ["none", "server", "anthropic", "grok", "openai", "local"];

/**
 * The modes that answer during a race. Grok is not one of them: it always reasons first, and its first words come
 * after 13.5 s (median), far longer than a rider can wait. It is used for the debrief after the ride,
 * and for the test in the settings.
 */
const RACE_MODES = ["server", "anthropic", "openai", "local"] as const satisfies readonly AiMode[];
export type RaceMode = (typeof RACE_MODES)[number];
/** The rider's own models that answer during a race. */
export type LiveAiMode = Exclude<RaceMode, "server">;

/** Whether this mode answers during a race; when not, the computed text is the answer, as without an AI. */
export const usedInRace = (mode: AiMode): mode is RaceMode => (RACE_MODES as readonly AiMode[]).includes(mode);

/** Shown instead of a saved API key or access token: they never go back to the interface. */
export const SAVED_KEY_MASK = "••••••••";

export interface Settings {
  /** Language of the interface, the coach (questions and answers) and the voice. */
  language: Language;
  /** Zwift rides folder (empty = Zwift's default folder, found by the main process). */
  activitiesDir: string;
  /** Safety margin applied to best efforts: 0.95 = 5% below your best numbers. */
  safety: number;
  /** Profile window in days (90 by default; 0 = full history). */
  profileDays: number;
  /** Best 5 and 20-minute powers typed by the rider, for a profile without the rides that show them. */
  typedBests?: TypedBests;
  /** Rider weight in kg (optional, only used to show W/kg in the profile). */
  weightKg?: number;
  /** Power delta for "can I attack?" without a number, in watts. */
  attackDeltaW: number;
  /** App-wide theme: system, light or dark. */
  theme: ThemeMode;
  /** Reads the coach's advice aloud during the race. */
  voiceEnabled: boolean;
  /** Voice chosen for the coach: a natural voice id ("neural:M2"), a system voice name, or empty for the most natural one available. */
  voiceName: string;
  /**
   * The coach speaks first: short alerts during the race (reserve, heart rate, sensors, distance to go), decided by
   * fixed rules, without a question. On by default: they are rare, and the mute button silences them with the voice.
   */
  alertsEnabled: boolean;
  /**
   * Keys of a handlebar remote (Electron accelerators, "" for none): one asks by voice like the microphone shortcut,
   * the other asks "Status?". Held as global shortcuts while the race window is open.
   */
  remoteVoiceKey: string;
  remoteStatusKey: string;
  /** Uses the dark theme for the floating window during the race. */
  raceDark: boolean;
  /** Plays the interface sounds (buttons, verdicts, race start). They stay silent while the coach speaks. */
  sfxEnabled: boolean;
  /** Volume of the interface sounds, from 0 (silent) to 1. */
  sfxVolume: number;
  /** Optional path to the whisper-cli binary (empty = auto-detect). */
  whisperBinaryPath: string;
  /** Optional path to the Whisper GGML model (empty = auto-detect). */
  whisperModelPath: string;
  /** Enables live reading of nearby rivals (Phase 4, Sauce for Zwift). */
  rivalsEnabled: boolean;
  /** Local address of Sauce for Zwift. */
  sauceUrl: string;
  /** Opens the race window automatically as soon as a Zwift ride is detected. */
  autoStartRace: boolean;
  /** Last start mode chosen: a race to a finish line, or a ride without one. */
  startMode: "race" | "ride";
  /** Who phrases the coach's answer (see AiMode). */
  aiMode: AiMode;
  serverUrl: string;
  token: string;
  /** Anthropic API key (encrypted at rest, never sent back to the interface). */
  anthropicKey: string;
  anthropicModel: string;
  /** Grok API key (encrypted at rest, never sent back to the interface). */
  grokKey: string;
  grokModel: string;
  /** Base URL of the OpenAI-compatible API, up to /v1. */
  openaiBaseUrl: string;
  /** Key of the OpenAI-compatible API (encrypted at rest, never sent back to the interface). */
  openaiKey: string;
  openaiModel: string;
  /** Base URL of the local model server, up to /v1 (Ollama by default). */
  localBaseUrl: string;
  localModel: string;
  /** True once first-time setup is complete. */
  setupDone: boolean;
  /** Sensors already chosen: reconnected without going through the list again. */
  devices: Partial<Record<"power" | "hr", RememberedDevice>>;
  /** Latest race distances entered (km), most recent first. */
  recentKm: number[];
  /** Saved keys that this computer cannot decrypt. Only told to the interface, never saved. */
  unreadableKeys?: SecretField[];
}

/** Settings fields encrypted at rest. */
export const SECRET_FIELDS = ["token", "anthropicKey", "grokKey", "openaiKey"] as const;
export type SecretField = (typeof SECRET_FIELDS)[number];

export interface RememberedDevice {
  id: string;
  name: string;
}

/** The rider's word, not a measure: the screens say so. */
export interface TypedBests extends AthleteProfile {
  /** They count like a ride of that day, and leave the profile period the same way. */
  typedAtMs: number;
}

export const DEFAULT_SETTINGS: Settings = {
  language: "en",
  activitiesDir: "",
  safety: 0.95,
  profileDays: 90,
  attackDeltaW: 100,
  theme: "system",
  voiceEnabled: true,
  voiceName: "",
  alertsEnabled: true,
  remoteVoiceKey: "",
  remoteStatusKey: "",
  raceDark: false,
  sfxEnabled: true,
  sfxVolume: 0.4,
  whisperBinaryPath: "",
  whisperModelPath: "",
  rivalsEnabled: true,
  sauceUrl: "http://127.0.0.1:1080",
  autoStartRace: false,
  startMode: "race",
  aiMode: "none",
  serverUrl: "http://127.0.0.1:8787",
  token: "dev-token",
  anthropicKey: "",
  anthropicModel: "claude-haiku-4-5",
  grokKey: "",
  grokModel: "grok-4.7",
  openaiBaseUrl: "https://api.openai.com/v1",
  openaiKey: "",
  openaiModel: "",
  localBaseUrl: "http://127.0.0.1:11434/v1",
  localModel: "",
  setupDone: false,
  devices: {},
  recentKm: [],
};

/**
 * What a backup of the rider's data carries (see app/main/backup.ts); each new setting must choose. Left out: keys and
 * tokens, and everything a file made by someone else must not decide on this computer: the programs it runs, the
 * folders it reads and the addresses the coach's facts go to.
 */
const IN_BACKUP: Readonly<Record<keyof Settings, boolean>> = {
  language: true,
  activitiesDir: false,
  safety: true,
  profileDays: true,
  typedBests: true,
  weightKg: true,
  attackDeltaW: true,
  theme: true,
  voiceEnabled: true,
  voiceName: true,
  alertsEnabled: true,
  remoteVoiceKey: true,
  remoteStatusKey: true,
  raceDark: true,
  sfxEnabled: true,
  sfxVolume: true,
  whisperBinaryPath: false,
  whisperModelPath: false,
  rivalsEnabled: true,
  sauceUrl: false,
  autoStartRace: true,
  startMode: true,
  aiMode: false,
  serverUrl: false,
  token: false,
  anthropicKey: false,
  anthropicModel: false,
  grokKey: false,
  grokModel: false,
  openaiBaseUrl: false,
  openaiKey: false,
  openaiModel: false,
  localBaseUrl: false,
  localModel: false,
  setupDone: false,
  devices: true,
  recentKm: true,
  unreadableKeys: false,
};

/** The settings a backup may carry, out of a settings object or a file; the values are not checked here. */
export function backupSettings(raw: object): Partial<Settings> {
  return Object.fromEntries(Object.entries(raw).filter(([key]) => Object.hasOwn(IN_BACKUP, key) && IN_BACKUP[key as keyof Settings]));
}

const MAX_RECENT = 4;

/** Puts a distance at the top of the list, without duplicates, 4 at most. */
export function pushRecentKm(list: readonly number[], km: number): number[] {
  const rounded = Math.round(km * 10) / 10;
  return [rounded, ...list.filter((k) => k !== rounded)].slice(0, MAX_RECENT);
}

function readDevice(v: unknown): RememberedDevice | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const { id, name } = v as Record<string, unknown>;
  return typeof id === "string" && id && typeof name === "string" ? { id, name } : undefined;
}

/** Bounds for numeric settings (an out-of-range value is reset to the default). */
export const LIMITS = {
  safety: { min: 0.8, max: 1 },
  attackDeltaW: { min: 10, max: 500 },
  typedBestW: { min: 50, max: 700 },
  weightKg: { min: 30, max: 200 },
  sfxVolume: { min: 0, max: 1 },
} as const;

/** The last day a Date can hold. */
const MAX_DATE_MS = 8.64e15;
const PROFILE_WINDOWS = [0, 90] as const;
const THEME_MODES: readonly ThemeMode[] = ["system", "light", "dark"];

const inRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

/** The best 5 and 20-minute powers typed by the rider, in whole watts, or what is wrong with them. */
export function readBests(best5min: unknown, best20min: unknown): { bests: AthleteProfile } | { problem: "range" | "order" } {
  const { min, max } = LIMITS.typedBestW;
  if (!inRange(best5min, min, max) || !inRange(best20min, min, max)) return { problem: "range" };
  const bests = { best5min: Math.round(best5min), best20min: Math.round(best20min) };
  // Twice the best 20 minutes or more is a slip of the keyboard, not a best 5 minutes.
  return bests.best5min > bests.best20min && bests.best5min < 2 * bests.best20min ? { bests } : { problem: "order" };
}

function readTypedBests(v: unknown): TypedBests | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const { best5min, best20min, typedAtMs } = v as Record<string, unknown>;
  const read = readBests(best5min, best20min);
  return "bests" in read && inRange(typedAtMs, 1, MAX_DATE_MS) ? { ...read.bests, typedAtMs } : undefined;
}

/**
 * Reads a settings file (possibly old or corrupted) and returns safe settings.
 * Unknown fields are dropped: e.g. `stravaToken`, the access token pasted by hand before the Strava
 * connection moved to OAuth (see app/main/stravaStore.ts), is ignored and disappears on the next save.
 */
export function normalizeSettings(raw: unknown, systemLanguage: Language = DEFAULT_SETTINGS.language): Settings {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const str = (k: keyof Settings, d: string) => (typeof r[k] === "string" ? (r[k] as string).trim() : d);
  // An address that cannot be used is left empty and asked for again: the default would send the rider's key or
  // token to a host they did not choose.
  const address = (k: "serverUrl" | "sauceUrl" | "openaiBaseUrl" | "localBaseUrl") => {
    const read = readAddress(str(k, DEFAULT_SETTINGS[k]));
    return "url" in read ? read.url : "";
  };
  const secret = (k: "anthropicKey" | "grokKey" | "openaiKey") => str(k, "").replace(/\s+/g, "").slice(0, 400);
  const model = (k: "anthropicModel" | "grokModel" | "openaiModel" | "localModel") => str(k, DEFAULT_SETTINGS[k]).slice(0, 200);
  const weightKg = inRange(r.weightKg, LIMITS.weightKg.min, LIMITS.weightKg.max)
    ? Math.round(r.weightKg * 10) / 10
    : undefined;
  const typedBests = readTypedBests(r.typedBests);
  // A key that is not a valid accelerator is dropped; the status key cannot repeat the voice key.
  const remoteVoiceKey = canonicalAccelerator(r.remoteVoiceKey) ?? "";
  const statusKey = canonicalAccelerator(r.remoteStatusKey) ?? "";
  const remoteStatusKey = remoteVoiceKey && statusKey && (["darwin", "win32"] as const).some((p) => sameShortcut(statusKey, remoteVoiceKey, p)) ? "" : statusKey;
  const profileDays =
    typeof r.profileDays === "number" && PROFILE_WINDOWS.includes(r.profileDays as (typeof PROFILE_WINDOWS)[number])
      ? r.profileDays
      : DEFAULT_SETTINGS.profileDays;
  return {
    // No language saved yet (first launch, or settings from before the choice existed): follow the system.
    language: isLanguage(r.language) ? r.language : systemLanguage,
    activitiesDir: str("activitiesDir", DEFAULT_SETTINGS.activitiesDir),
    safety: inRange(r.safety, LIMITS.safety.min, LIMITS.safety.max) ? r.safety : DEFAULT_SETTINGS.safety,
    profileDays,
    ...(typedBests && { typedBests }),
    ...(weightKg !== undefined && { weightKg }),
    attackDeltaW: inRange(r.attackDeltaW, LIMITS.attackDeltaW.min, LIMITS.attackDeltaW.max)
      ? Math.round(r.attackDeltaW)
      : DEFAULT_SETTINGS.attackDeltaW,
    theme: THEME_MODES.includes(r.theme as ThemeMode) ? (r.theme as ThemeMode) : DEFAULT_SETTINGS.theme,
    voiceEnabled: typeof r.voiceEnabled === "boolean" ? r.voiceEnabled : DEFAULT_SETTINGS.voiceEnabled,
    voiceName: str("voiceName", DEFAULT_SETTINGS.voiceName).slice(0, 200),
    alertsEnabled: typeof r.alertsEnabled === "boolean" ? r.alertsEnabled : DEFAULT_SETTINGS.alertsEnabled,
    remoteVoiceKey,
    remoteStatusKey,
    raceDark: typeof r.raceDark === "boolean" ? r.raceDark : DEFAULT_SETTINGS.raceDark,
    sfxEnabled: typeof r.sfxEnabled === "boolean" ? r.sfxEnabled : DEFAULT_SETTINGS.sfxEnabled,
    sfxVolume: inRange(r.sfxVolume, LIMITS.sfxVolume.min, LIMITS.sfxVolume.max)
      ? Math.round(r.sfxVolume * 100) / 100
      : DEFAULT_SETTINGS.sfxVolume,
    whisperBinaryPath: str("whisperBinaryPath", DEFAULT_SETTINGS.whisperBinaryPath),
    whisperModelPath: str("whisperModelPath", DEFAULT_SETTINGS.whisperModelPath),
    rivalsEnabled: typeof r.rivalsEnabled === "boolean" ? r.rivalsEnabled : DEFAULT_SETTINGS.rivalsEnabled,
    sauceUrl: address("sauceUrl") || DEFAULT_SETTINGS.sauceUrl,
    autoStartRace: typeof r.autoStartRace === "boolean" ? r.autoStartRace : DEFAULT_SETTINGS.autoStartRace,
    startMode: r.startMode === "ride" ? "ride" : "race",
    aiMode: AI_MODES.includes(r.aiMode as AiMode) ? (r.aiMode as AiMode) : DEFAULT_SETTINGS.aiMode,
    serverUrl: address("serverUrl"),
    // "jeton-de-dev" was the fake server's token before the English rename.
    token: str("token", DEFAULT_SETTINGS.token).replace(/^jeton-de-dev$/, DEFAULT_SETTINGS.token),
    anthropicKey: secret("anthropicKey"),
    anthropicModel: model("anthropicModel") || DEFAULT_SETTINGS.anthropicModel,
    grokKey: secret("grokKey"),
    grokModel: model("grokModel") || DEFAULT_SETTINGS.grokModel,
    openaiBaseUrl: address("openaiBaseUrl"),
    openaiKey: secret("openaiKey"),
    openaiModel: model("openaiModel"),
    localBaseUrl: address("localBaseUrl"),
    localModel: model("localModel"),
    setupDone: r.setupDone === true,
    devices: devicesFrom(r.devices),
    recentKm: Array.isArray(r.recentKm)
      ? r.recentKm.filter((k): k is number => inRange(k, 0.1, 500)).slice(0, MAX_RECENT)
      : [],
  };
}

/**
 * The secrets that go to an address the rider types. Each belongs to that address: it is forgotten when the address
 * leads elsewhere (see SettingsStore.update). The Anthropic and Grok keys are not listed: their addresses are constants
 * (see app/main/directLlm.ts).
 */
export const SECRET_ADDRESS = { token: "serverUrl", openaiKey: "openaiBaseUrl" } as const satisfies Partial<Record<keyof Settings, keyof Settings>>;

/** The token of the simulated server (npm run server:fake) is public: it is neither hidden nor forgotten. */
export const PUBLIC_TOKEN = DEFAULT_SETTINGS.token;

/** Settings as the interface sees them: a saved API key or access token is replaced by a mask. */
export function withMaskedKeys(s: Settings): Settings {
  return {
    ...s,
    token: s.token && s.token !== PUBLIC_TOKEN ? SAVED_KEY_MASK : s.token,
    anthropicKey: s.anthropicKey ? SAVED_KEY_MASK : "",
    grokKey: s.grokKey ? SAVED_KEY_MASK : "",
    openaiKey: s.openaiKey ? SAVED_KEY_MASK : "",
  };
}

/** Drops the masks the interface sends back unchanged, so that saving the form keeps the saved keys. */
export function withoutKeyMasks(patch: Partial<Settings>): Partial<Settings> {
  const out = { ...patch };
  if (out.token === SAVED_KEY_MASK) delete out.token;
  if (out.anthropicKey === SAVED_KEY_MASK) delete out.anthropicKey;
  if (out.grokKey === SAVED_KEY_MASK) delete out.grokKey;
  if (out.openaiKey === SAVED_KEY_MASK) delete out.openaiKey;
  return out;
}

function devicesFrom(raw: unknown): Settings["devices"] {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const out: Settings["devices"] = {};
  const power = readDevice(r.power);
  const hr = readDevice(r.hr);
  if (power) out.power = power;
  if (hr) out.hr = hr;
  return out;
}
