/**
 * Ce que le processus principal (Node) expose a l'interface, via le preload.
 * L'interface n'a pas acces a Node directement : c'est plus sur.
 */
import type { CoachRequest } from "../../src/coach/request";
import type { CriticalPowerModel } from "../../src/engine/criticalPower";
import type { PowerCurvePoint } from "../../src/engine/powerCurve";
import type { GameProgress } from "../../src/race/gameProgress";
import type { Sample } from "../../src/types";
import type { Settings } from "./settings";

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
  | { ok: true; curve: PowerCurvePoint[]; model: CriticalPowerModel; safety: number; rides: number }
  | { ok: false; error: string };

export interface PhraseMessage {
  text?: string;
  error?: string;
  ms: number;
}

export type WindowMode = "normal" | "race";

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
  /** Suivi du fichier inProgressActivity.fit ecrit par Zwift. */
  onGameProgress(callback: (message: GameProgressMessage) => void): () => void;
  /** Garde la fenetre au-dessus du jeu. */
  setAlwaysOnTop(on: boolean): void;
  /** Petite fenetre toujours visible pendant la course, grande fenetre sinon. */
  setWindowMode(mode: WindowMode): void;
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
  setupStatus(): Promise<SetupStatus>;
  checkServer(): Promise<{ ok: boolean; message: string }>;
  /** Demande au serveur de formuler les faits (le serveur detient la cle du modele). */
  phrase(request: CoachRequest): Promise<PhraseMessage>;
  platform: string;
}

declare global {
  interface Window {
    coach: CoachApi;
  }
}
