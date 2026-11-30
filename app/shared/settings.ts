/**
 * Reglages de l'application, enregistres sur l'ordinateur de l'utilisateur.
 * Le jeton d'abonne identifie l'abonnement ; ce n'est PAS la cle du modele (qui reste sur le serveur).
 */
export interface Settings {
  /** Dossier des sorties Zwift (vide = dossier par defaut Documents/Zwift/Activities). */
  activitiesDir: string;
  /** Marge de securite appliquee aux records : 0.95 = 5 % sous tes meilleurs chiffres. */
  safety: number;
  /** Ecart de puissance pour "je peux attaquer ?" sans chiffre, en watts. */
  attackDeltaW: number;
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
  attackDeltaW: 100,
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
} as const;

const inRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

/** Relit un fichier de reglages (peut-etre ancien ou abime) et renvoie des reglages surs. */
export function normalizeSettings(raw: unknown): Settings {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const str = (k: keyof Settings, d: string) => (typeof r[k] === "string" ? (r[k] as string).trim() : d);
  const url = str("serverUrl", DEFAULT_SETTINGS.serverUrl);
  return {
    activitiesDir: str("activitiesDir", DEFAULT_SETTINGS.activitiesDir),
    safety: inRange(r.safety, LIMITS.safety.min, LIMITS.safety.max) ? r.safety : DEFAULT_SETTINGS.safety,
    attackDeltaW: inRange(r.attackDeltaW, LIMITS.attackDeltaW.min, LIMITS.attackDeltaW.max)
      ? Math.round(r.attackDeltaW)
      : DEFAULT_SETTINGS.attackDeltaW,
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
