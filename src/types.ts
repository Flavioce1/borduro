/** Une mesure a un instant donne de la course. */
export interface Sample {
  /** Secondes ecoulees depuis le depart de la course. */
  t: number;
  /** Puissance en watts. */
  power: number;
  /** Frequence cardiaque en bpm. */
  hr?: number;
  /** Cadence en tours par minute. */
  cadence?: number;
  /** Vitesse en km/h. */
  speedKmh?: number;
  /** Distance parcourue en metres. */
  distanceM?: number;
}

/** Ce qu'on sait de l'athlete avant la course (calcule depuis les fichiers FIT locaux). */
export interface AthleteProfile {
  /** Meilleure puissance moyenne sur 5 minutes, en watts. */
  best5min: number;
  /** Meilleure puissance moyenne sur 20 minutes, en watts. */
  best20min: number;
}

/**
 * Une source de donnees (replay, Sauce, Bluetooth...).
 * Le reste de l'application ne connait que cette interface :
 * changer de source ne change pas le moteur.
 */
export interface DataSource {
  /** Demarre l'emission des mesures. Se termine quand la source est finie ou arretee. */
  start(onSample: (sample: Sample) => void): Promise<void>;
  stop(): void;
}
