import type { Sample } from "../types";

/**
 * Zwift ecrit pendant la sortie un fichier "inProgressActivity.fit" dans ton dossier Activities.
 * Ce module en tire la distance parcourue dans le jeu, sans logiciel tiers ni reseau.
 * Le fichier n'est pas reecrit a chaque seconde : on mesure son retard et on le compense.
 */

export interface GameProgress {
  /** Distance parcourue dans le jeu au moment de la derniere mesure du fichier, en metres. */
  distanceM: number;
  /** Vitesse moyenne dans le jeu sur les dernieres secondes du fichier, en km/h. */
  speedKmh: number;
  /** Heure absolue (ms) de la derniere mesure du fichier. */
  lastSampleMs: number;
}

/** Fenetre utilisee pour lisser la vitesse (une vitesse instantanee est trop bruitee). */
const SPEED_WINDOW_S = 30;

export function progressFromSamples(startMs: number, samples: readonly Sample[]): GameProgress | undefined {
  const withDistance = samples.filter((s) => typeof s.distanceM === "number");
  const last = withDistance[withDistance.length - 1];
  if (!last || last.distanceM === undefined) return undefined;

  const from = withDistance.find((s) => s.t >= last.t - SPEED_WINDOW_S) ?? last;
  const dt = last.t - from.t;
  const dd = last.distanceM - (from.distanceM ?? last.distanceM);
  const speedKmh = dt > 0 ? (dd / dt) * 3.6 : (last.speedKmh ?? 0);

  return { distanceM: last.distanceM, speedKmh, lastSampleMs: startMs + last.t * 1000 };
}

/** Au-dela de ce retard, le fichier ne suit plus la course : on ne l'utilise pas. */
export const MAX_FILE_LAG_S = 90;

export interface RemainingEstimate {
  /** Distance restante estimee, en metres (jamais negative). */
  remainingM: number;
  /** Retard du fichier par rapport a maintenant, en secondes. */
  lagS: number;
}

/**
 * Distance restante jusqu'a l'arrivee.
 * - raceDistanceM : distance de la course saisie au depart.
 * - startDistanceM : distance lue dans le fichier quand le depart a ete donne.
 * Le retard du fichier est compense par la vitesse moyenne recente.
 * Renvoie undefined si le fichier est trop en retard pour etre fiable.
 */
export function estimateRemaining(
  raceDistanceM: number,
  startDistanceM: number,
  progress: GameProgress,
  nowMs: number,
): RemainingEstimate | undefined {
  if (!(raceDistanceM > 0)) throw new Error("La distance de course doit etre positive.");
  const lagS = Math.max(0, (nowMs - progress.lastSampleMs) / 1000);
  if (lagS > MAX_FILE_LAG_S) return undefined;
  const covered = progress.distanceM - startDistanceM + (progress.speedKmh / 3.6) * lagS;
  return { remainingM: Math.max(0, raceDistanceM - covered), lagS };
}
