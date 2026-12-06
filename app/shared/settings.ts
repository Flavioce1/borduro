/**
 * Reglages de l'application, enregistres sur l'ordinateur de l'utilisateur.
 * Le jeton d'acces autorise l'application aupres du serveur ; ce n'est PAS la cle du modele (qui reste sur le serveur).
 */
export type ThemeMode = "system" | "light" | "dark";

export interface Settings {
  /** Dossier des sorties Zwift (vide = dossier par defaut Documents/Zwift/Activities). */
  activitiesDir: string;
  /** Marge de securite appliquee aux records : 0.95 = 5 % sous tes meilleurs chiffres. */
  safety: number;
  /** Fenetre de calcul du profil en jours (90 par defaut ; 0 = tout l'historique). */
  profileDays: number;
  /** Poids de l'athlete en kg (optionnel, sert uniquement a afficher les W/kg dans le profil). */
  weightKg?: number;
  /** Ecart de puissance pour "je peux attaquer ?" sans chiffre, en watts. */
  attackDeltaW: number;
  /** Theme global de l'application : systeme, clair ou sombre. */
  theme: ThemeMode;
  /** Lit les conseils du coach a voix haute pendant la course. */
  voiceEnabled: boolean;
  /** Active le theme sombre sur la fenetre flottante pendant la course. */
  raceDark: boolean;
  /** Chemin optionnel du binaire whisper-cli (vide = detection automatique). */
  whisperBinaryPath: string;
  /** Chemin optionnel du modele GGML Whisper (vide = detection automatique). */
  whisperModelPath: string;
  /** Active la lecture en direct des rivaux proches (Phase 4, Sauce for Zwift). */
  rivalsEnabled: boolean;
  /** Adresse locale de Sauce for Zwift. */
  sauceUrl: string;
  /** Ouvre automatiquement la fenetre de course des qu'une sortie Zwift active est detectee. */
  autoStartRace: boolean;
  /** Jeton OAuth Strava (chiffre au repos) pour lire tes dernieres sorties Strava. */
  stravaToken: string;
  serverUrl: string;
  token: string;
  /** Vrai une fois la premiere installation terminee. */
  setupDone: boolean;
  /** Capteurs deja choisis : reconnectes sans repasser par la liste. */
  devices: Partial<Record<"power" | "hr", RememberedDevice>>;
  /** Dernieres distances de course saisies (km), la plus recente en premier. */
  recentKm: number[];
}

export interface RememberedDevice {
  id: string;
  name: string;
}

export const DEFAULT_SETTINGS: Settings = {
  activitiesDir: "",
  safety: 0.95,
  profileDays: 90,
  attackDeltaW: 100,
  theme: "system",
  voiceEnabled: true,
  raceDark: false,
  whisperBinaryPath: "",
  whisperModelPath: "",
  rivalsEnabled: true,
  sauceUrl: "http://127.0.0.1:1080",
  autoStartRace: false,
  stravaToken: "",
  serverUrl: "http://127.0.0.1:8787",
  token: "jeton-de-dev",
  setupDone: false,
  devices: {},
  recentKm: [],
};

const MAX_RECENT = 4;

/** Ajoute une distance en tete de liste, sans doublon, 4 au maximum. */
export function pushRecentKm(list: readonly number[], km: number): number[] {
  const rounded = Math.round(km * 10) / 10;
  return [rounded, ...list.filter((k) => k !== rounded)].slice(0, MAX_RECENT);
}

function readDevice(v: unknown): RememberedDevice | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const { id, name } = v as Record<string, unknown>;
  return typeof id === "string" && id && typeof name === "string" ? { id, name } : undefined;
}

/** Bornes des reglages chiffres (une valeur hors bornes est ramenee a la valeur par defaut). */
export const LIMITS = {
  safety: { min: 0.8, max: 1 },
  attackDeltaW: { min: 10, max: 500 },
  weightKg: { min: 30, max: 200 },
} as const;

const PROFILE_WINDOWS = [0, 90] as const;
const THEME_MODES: readonly ThemeMode[] = ["system", "light", "dark"];

const inRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

/** Relit un fichier de reglages (peut-etre ancien ou abime) et renvoie des reglages surs. */
export function normalizeSettings(raw: unknown): Settings {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const str = (k: keyof Settings, d: string) => (typeof r[k] === "string" ? (r[k] as string).trim() : d);
  const url = str("serverUrl", DEFAULT_SETTINGS.serverUrl);
  const sauce = str("sauceUrl", DEFAULT_SETTINGS.sauceUrl);
  const weightKg = inRange(r.weightKg, LIMITS.weightKg.min, LIMITS.weightKg.max)
    ? Math.round(r.weightKg * 10) / 10
    : undefined;
  const profileDays =
    typeof r.profileDays === "number" && PROFILE_WINDOWS.includes(r.profileDays as (typeof PROFILE_WINDOWS)[number])
      ? r.profileDays
      : DEFAULT_SETTINGS.profileDays;
  return {
    activitiesDir: str("activitiesDir", DEFAULT_SETTINGS.activitiesDir),
    safety: inRange(r.safety, LIMITS.safety.min, LIMITS.safety.max) ? r.safety : DEFAULT_SETTINGS.safety,
    profileDays,
    ...(weightKg !== undefined && { weightKg }),
    attackDeltaW: inRange(r.attackDeltaW, LIMITS.attackDeltaW.min, LIMITS.attackDeltaW.max)
      ? Math.round(r.attackDeltaW)
      : DEFAULT_SETTINGS.attackDeltaW,
    theme: THEME_MODES.includes(r.theme as ThemeMode) ? (r.theme as ThemeMode) : DEFAULT_SETTINGS.theme,
    voiceEnabled: typeof r.voiceEnabled === "boolean" ? r.voiceEnabled : DEFAULT_SETTINGS.voiceEnabled,
    raceDark: typeof r.raceDark === "boolean" ? r.raceDark : DEFAULT_SETTINGS.raceDark,
    whisperBinaryPath: str("whisperBinaryPath", DEFAULT_SETTINGS.whisperBinaryPath),
    whisperModelPath: str("whisperModelPath", DEFAULT_SETTINGS.whisperModelPath),
    rivalsEnabled: typeof r.rivalsEnabled === "boolean" ? r.rivalsEnabled : DEFAULT_SETTINGS.rivalsEnabled,
    sauceUrl: /^https?:\/\/[^\s]+$/.test(sauce) ? sauce.replace(/\/+$/, "") : DEFAULT_SETTINGS.sauceUrl,
    autoStartRace: typeof r.autoStartRace === "boolean" ? r.autoStartRace : DEFAULT_SETTINGS.autoStartRace,
    stravaToken: str("stravaToken", DEFAULT_SETTINGS.stravaToken),
    serverUrl: /^https?:\/\/[^\s]+$/.test(url) ? url.replace(/\/+$/, "") : DEFAULT_SETTINGS.serverUrl,
    token: str("token", DEFAULT_SETTINGS.token),
    setupDone: r.setupDone === true,
    devices: devicesFrom(r.devices),
    recentKm: Array.isArray(r.recentKm)
      ? r.recentKm.filter((k): k is number => inRange(k, 0.1, 500)).slice(0, MAX_RECENT)
      : [],
  };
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
