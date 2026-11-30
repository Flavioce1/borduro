/**
 * Ce que le processus principal (Node) expose a l'interface, via le preload.
 * L'interface n'a pas acces a Node directement : c'est plus sur.
 */

export interface BleDeviceChoice {
  id: string;
  name: string;
}

export interface GameProgressMessage {
  /** Distance parcourue dans le jeu (m), vitesse recente (km/h), heure de la derniere mesure (ms). */
  progress: { distanceM: number; speedKmh: number; lastSampleMs: number } | undefined;
  /** Heure de modification du fichier (ms). */
  fileMtimeMs: number;
  /** Secondes depuis l'ecriture precedente du fichier (undefined a la premiere lecture). */
  writeIntervalS: number | undefined;
  error?: string;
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
  platform: string;
}

declare global {
  interface Window {
    coach: CoachApi;
  }
}
