/**
 * Ce que le processus principal (Node) expose a l'interface, via le preload.
 * L'interface n'a pas acces a Node directement : c'est plus sur.
 */
import type { CoachRequest } from "../../src/coach/request";
import type { CriticalPowerModel } from "../../src/engine/criticalPower";
import type { PowerCurvePoint } from "../../src/engine/powerCurve";
import type { GameProgress } from "../../src/race/gameProgress";
import type { RivalsSnapshot } from "../../src/rivals/types";
import type { Sample } from "../../src/types";
import type { Settings, ThemeMode } from "./settings";

export interface BleDeviceChoice {
  id: string;
  name: string;
}

export interface GameProgressMessage {
  /** Distance parcourue dans le jeu, vitesses, heure de la derniere mesure. */
  progress: GameProgress | undefined;
  /** Heure de modification du fichier (ms). */
  fileMtimeMs: number;
  /** Secondes depuis l'ecriture precedente du fichier (undefined a la premiere lecture). */
  writeIntervalS: number | undefined;
  error?: string;
}

export type ProfileMessage =
  | {
      ok: true;
      curve: PowerCurvePoint[];
      model: CriticalPowerModel;
      safety: number;
      rides: number;
      importedRides: number;
      skipped: number;
      windowDays: number;
      usedAllHistory: boolean;
    }
  | { ok: false; error: string };

export interface PhraseMessage {
  text?: string;
  error?: string;
  ms: number;
}

export type WindowMode = "normal" | "race";

/** Journal d'une course : resume et questions, jamais de serie de mesures. */
export interface RaceJournal {
  date: string;
  source: string;
  raceDistanceM: number;
  summary: { durationS: number; avgPower: number | undefined; minBalancePercent: number; gapS: number };
  /** Evaluation phase 3 : est-ce que le coach t'a fait cramer ? */
  bonked?: boolean;
  /** Note libre facultative sur la course. */
  note?: string;
  exchanges: {
    atS: number;
    question: string;
    quickText: string;
    text?: string;
    verdict?: string;
    refused?: boolean;
    ms?: number;
    transcribeMs?: number;
    useful?: boolean;
  }[];
}

export interface WhisperStatusMessage {
  ready: boolean;
  binaryPath?: string;
  modelPath?: string;
  message: string;
}

export interface TranscribeMessage {
  ok: boolean;
  text?: string;
  error?: string;
  ms: number;
}

export interface ZwiftRouteInfo {
  totalDistanceM: number;
  routeDistanceM: number;
  leadinM: number;
  ascentM: number;
  logMtimeMs: number;
}

export interface StravaStatusMessage {
  ok: boolean;
  athleteName?: string;
  rides: { date: string; name: string; distanceKm: number; avgPowerW?: number; avgHr?: number; durationMin: number }[];
  weekKm: number;
  weekHours: number;
  message: string;
}

export interface SetupStatus {
  activitiesDir: string;
  exists: boolean;
  /** Nombre de sorties exploitables dans le dossier. */
  rides: number;
}

export interface CoachApi {
  /** Liste des capteurs trouves pendant une recherche Bluetooth. */
  onBleDevices(callback: (devices: BleDeviceChoice[]) => void): () => void;
  /** Choisit un capteur dans la liste ("" pour annuler la recherche). */
  chooseBleDevice(id: string): void;
  /** Annonce le type de capteur recherche (pour reprendre le capteur deja choisi). */
  expectBle(kind: "power" | "hr"): void;
  /** Oublie le capteur retenu : la liste sera proposee a la prochaine connexion. */
  forgetBle(kind: "power" | "hr"): void;
  /** Question declenchee par un raccourci clavier global (pendant la course). */
  onShortcutAsk(callback: (question: string) => void): () => void;
  /** Bascule micro (Push-to-Talk) declenchee par un raccourci clavier global. */
  onShortcutVoice(callback: () => void): () => void;
  /** Signale qu'un ou plusieurs raccourcis globaux sont deja pris par une autre application. */
  onShortcutWarning(callback: (accelerators: string[]) => void): () => void;
  /** Diffusion progressive (streaming SSE) d'une reponse du coach. */
  onCoachDelta(callback: (delta: { requestId: string; text: string }) => void): () => void;
  /** Enregistre le journal de course sur l'ordinateur ; renvoie le chemin du fichier. */
  saveRace(journal: RaceJournal): Promise<string>;
  /** Relit les courses enregistrées sur cet ordinateur, de la plus récente à la plus ancienne. */
  listRaces(): Promise<RaceJournal[]>;
  /** Supprime une course enregistrée du journal local. */
  deleteRace(date: string): Promise<boolean>;
  /** Exporte le journal en Markdown vers un fichier choisi par l'utilisateur. */
  exportJournal(markdown: string): Promise<string | undefined>;
  /** Suivi du fichier inProgressActivity.fit ecrit par Zwift. */
  onGameProgress(callback: (message: GameProgressMessage) => void): () => void;
  /** Coureurs proches et telemetrie du jeu en direct (Phase 4, lecture seule en memoire). */
  onRivals(callback: (snapshot: RivalsSnapshot) => void): () => void;
  /** Dernier etat connu de la sortie Zwift en cours (fichier FIT + Log parcours + Sauce). */
  getLiveGame(): Promise<{ game?: GameProgressMessage; rivals?: RivalsSnapshot; route?: ZwiftRouteInfo }>;
  /** Parcours Zwift detecte automatiquement dans Logs/Log.txt (distance totale + denivele). */
  onZwiftRoute(callback: (route: ZwiftRouteInfo | undefined) => void): () => void;
  /** Signale qu'une nouvelle sortie .fit a ete enregistree et que le profil doit etre actualise. */
  onProfileStale(callback: () => void): () => void;
  /** Garde la fenetre au-dessus du jeu. */
  setAlwaysOnTop(on: boolean): void;
  /** Petite fenetre toujours visible pendant la course, grande fenetre sinon. */
  setWindowMode(mode: WindowMode): void;
  /** Etend ou replie le panneau Peloton & Mes donnees dans la fenetre de course. */
  setRaceExpanded(expanded: boolean): void;
  /** Synchronise le theme natif de la fenetre Electron (system, light, dark). */
  setNativeTheme(theme: ThemeMode): void;
  /** Profil calcule depuis les fichiers FIT locaux. */
  getProfile(): Promise<ProfileMessage>;
  /** Sorties disponibles pour le rejeu. */
  listRides(): Promise<{ file: string; sizeKb: number }[]>;
  loadRide(file: string): Promise<Sample[]>;
  getSettings(): Promise<Settings>;
  /** Modifie des reglages ; renvoie les reglages enregistres (valeurs verifiees). */
  setSettings(patch: Partial<Settings>): Promise<Settings>;
  /** Ouvre le selecteur de dossier du systeme ; undefined si annule. */
  chooseFolder(): Promise<string | undefined>;
  /** Ouvre un selecteur multi-fichiers .fit (Garmin, export Strava...) et les importe dans le profil local. */
  importFitFiles(): Promise<{ imported: number }>;
  setupStatus(): Promise<SetupStatus>;
  checkServer(): Promise<{ ok: boolean; message: string }>;
  checkSauce(): Promise<{ ok: boolean; count?: number; message: string }>;
  checkStrava(): Promise<StravaStatusMessage>;
  whisperStatus(): Promise<WhisperStatusMessage>;
  transcribeAudio(wav: Uint8Array): Promise<TranscribeMessage>;
  downloadWhisperModel(preset?: "tiny" | "base"): Promise<{ ok: boolean; modelPath?: string; error?: string }>;
  onWhisperDownloadProgress(callback: (percent: number) => void): () => void;
  /** Demande au serveur de formuler les faits (le serveur detient la cle du modele). */
  phrase(request: CoachRequest, requestId?: string): Promise<PhraseMessage>;
  platform: string;
}

declare global {
  interface Window {
    coach: CoachApi;
  }
}
