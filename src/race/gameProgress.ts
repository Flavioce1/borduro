import type { Sample } from "../types";

/**
 * Zwift ecrit pendant la sortie un fichier "inProgressActivity.fit" dans ton dossier Activities.
 * Ce module en tire la distance parcourue dans le jeu, sans logiciel tiers ni reseau.
 * Le fichier n'est pas reecrit a chaque seconde : on mesure son retard et on le compense.
 */

export interface GameProgress {
  /** Distance parcourue dans le jeu au moment de la derniere mesure du fichier, en metres. */
  distanceM: number;
  /** Vitesse moyenne dans le jeu sur les 30 dernieres secondes, en km/h (sert a compenser le retard). */
  speedKmh: number;
  /** Vitesse moyenne sur les 5 dernieres minutes, en km/h : plus stable, sert a estimer le temps restant. */
  trendSpeedKmh: number;
  /** Heure absolue (ms) de la derniere mesure du fichier. */
  lastSampleMs: number;
  /** Heure absolue (ms) du debut de la sortie Zwift (premiere mesure du fichier) : sert au chrono. */
  rideStartMs?: number;
  /** Dernieres mesures lues dans le fichier (secours automatique si le capteur Bluetooth est absent). */
  lastPowerW?: number;
  lastHr?: number;
  lastCadence?: number;
}

/** Fenetres de lissage de la vitesse (une vitesse instantanee est trop bruitee). */
const SPEED_WINDOW_S = 30;
const TREND_WINDOW_S = 300;

/** Vitesse moyenne (km/h) sur les `windowS` dernieres secondes d'une liste de mesures avec distance. */
export function averageSpeed(withDistance: readonly Sample[], windowS: number): number {
  const last = withDistance[withDistance.length - 1];
  if (!last || last.distanceM === undefined) return 0;
  const from = withDistance.find((s) => s.t >= last.t - windowS) ?? last;
  const dt = last.t - from.t;
  const dd = last.distanceM - (from.distanceM ?? last.distanceM);
  return dt > 0 ? (dd / dt) * 3.6 : (last.speedKmh ?? 0);
}

export function progressFromSamples(startMs: number, samples: readonly Sample[]): GameProgress | undefined {
  const withDistance = samples.filter((s) => typeof s.distanceM === "number");
  const last = withDistance[withDistance.length - 1];
  if (!last || last.distanceM === undefined) return undefined;

  return {
    distanceM: last.distanceM,
    speedKmh: averageSpeed(withDistance, SPEED_WINDOW_S),
    trendSpeedKmh: averageSpeed(withDistance, TREND_WINDOW_S),
    lastSampleMs: startMs + last.t * 1000,
    rideStartMs: startMs,
    ...(typeof last.power === "number" && Number.isFinite(last.power) && { lastPowerW: Math.round(last.power) }),
    ...(typeof last.hr === "number" && Number.isFinite(last.hr) && { lastHr: Math.round(last.hr) }),
    ...(typeof last.cadence === "number" && Number.isFinite(last.cadence) && { lastCadence: Math.round(last.cadence) }),
  };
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
