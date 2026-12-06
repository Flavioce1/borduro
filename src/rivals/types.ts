export type RiderCategory = "A+" | "A" | "B" | "C" | "D";

export interface RiderRecentRide {
  date: string;
  name: string;
  distanceKm: number;
  avgPowerW?: number;
  avgHr?: number;
  durationMin: number;
}

/**
 * Coureur proche lu en direct (en memoire uniquement, jamais enregistre sur disque).
 * gapS > 0 : coureur devant toi. gapS < 0 : coureur derriere toi.
 */
export interface NearbyRider {
  id: string;
  firstName?: string;
  lastName?: string;
  name: string;
  /** Code pays ISO alpha-2 (ex. "FR", "GB", "BE"). */
  country?: string;
  /** Drapeau emoji derive du code pays. */
  flag?: string;
  team?: string;
  gapS: number;
  gapDistanceM?: number;
  powerW?: number;
  wkg?: number;
  hr?: number;
  cadence?: number;
  speedKmh?: number;
  draftW?: number;
  distanceM?: number;
  weightKg?: number;
  ftpW?: number;
  category?: RiderCategory;
  racingScore?: number;
  ftpWkg?: number;
  /** Meilleurs efforts observes sur la sortie en cours (Sauce stats.power.peaks). */
  peak5sW?: number;
  peak1mW?: number;
  peak5mW?: number;
  avgPowerW?: number;
  avgHr?: number;
  /** Dernieres sorties connues si une source externe les fournit. */
  recentRides?: RiderRecentRide[];
}

export interface RivalGroup {
  /** Ecart moyen du groupe par rapport a toi, en secondes (> 0 devant). */
  gapS: number;
  avgPowerW?: number;
  avgWkg?: number;
  speedKmh?: number;
  size: number;
  riders: NearbyRider[];
}

export interface SelfGameTelemetry {
  powerW?: number;
  hr?: number;
  cadence?: number;
  speedKmh?: number;
  distanceM?: number;
  /** Distance restante exacte de la course Zwift (m), si fournie par Sauce. */
  remainingM?: number;
  /** Distance totale de l'evenement Zwift (m), si connue. */
  eventDistanceM?: number;
  /** Nom de l'evenement ou du parcours, si disponible. */
  eventName?: string;
}

export interface RivalsSnapshot {
  updatedAtMs: number;
  source: "sauce" | "replay";
  nearby: NearbyRider[];
  /** Donnees live du coureur suivi (watching: true) lorsqu'elles sont fournies par Sauce. */
  self?: SelfGameTelemetry;
}
