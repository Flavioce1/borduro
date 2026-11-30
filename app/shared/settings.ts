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
}

export const DEFAULT_SETTINGS: Settings = {
  activitiesDir: "",
  safety: 0.95,
  attackDeltaW: 100,
  serverUrl: "http://127.0.0.1:8787",
  token: "jeton-de-dev",
  setupDone: false,
};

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
  };
}
