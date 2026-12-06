import type { GameProgress } from "./gameProgress";

/**
 * Compteur de distance en direct a partir de Documents/Zwift/Logs/Log.txt.
 *
 * Zwift n'ecrit son fichier de sortie (inProgressActivity.fit) qu'environ toutes les 10 minutes,
 * mais il note dans Log.txt, toutes les 8 secondes environ, une ligne
 * "[HH:MM:SS] FPS <images/s>, <x>, <y>, <z>" avec la position du coureur en centimetres.
 * La somme des segments entre deux positions suit la distance du fichier FIT a 1-3 % pres
 * (mesure du 6 decembre 2026). On s'en sert entre deux ecritures du fichier, qui reste la reference.
 */

export interface PositionPoint {
  /** Heure absolue de la ligne (ms). */
  atMs: number;
  /** Position dans le monde du jeu, en centimetres. */
  x: number;
  y: number;
  z: number;
}

const FPS_LINE = /^\[(\d{2}):(\d{2}):(\d{2})\] FPS [\d.]+, (-?\d+), (-?\d+), (-?\d+)/gm;
const DAY_MS = 86_400_000;

/**
 * Lit les positions du journal. Les lignes n'ont que l'heure : on les date du jour de `nowMs`,
 * et une heure situee dans le futur appartient a la veille (sortie commencee avant minuit).
 */
export function parseLogPositions(content: string, nowMs: number): PositionPoint[] {
  const today = new Date(nowMs);
  today.setHours(0, 0, 0, 0);
  const points: PositionPoint[] = [];
  for (const m of content.matchAll(FPS_LINE)) {
    let atMs = today.getTime() + ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000;
    if (atMs > nowMs + 60_000) atMs -= DAY_MS;
    points.push({ atMs, x: Number(m[4]), y: Number(m[5]), z: Number(m[6]) });
  }
  return points;
}

/** Au-dela de cette vitesse entre deux positions, c'est un saut (arrivee dans le monde, changement de parcours). */
const TELEPORT_MS = 30; // 108 km/h
/** Entre deux lignes plus espacees, la corde coupe les virages : on complete avec la vitesse d'avant. */
const MAX_REGULAR_GAP_S = 20;
const SPEED_WINDOW_S = 30;
const TREND_WINDOW_S = 300;

interface OdoPoint {
  atMs: number;
  /** Distance cumulee depuis la premiere position, en metres. */
  odoM: number;
}

export class Odometer {
  private readonly points: OdoPoint[] = [];

  constructor(positions: readonly PositionPoint[]) {
    let previous: PositionPoint | undefined;
    let odoM = 0;
    for (const p of positions) {
      if (previous && p.atMs > previous.atMs) {
        const dtS = (p.atMs - previous.atMs) / 1000;
        const chordM = Math.hypot(p.x - previous.x, p.y - previous.y, p.z - previous.z) / 100;
        if (chordM / dtS <= TELEPORT_MS) {
          odoM += dtS > MAX_REGULAR_GAP_S ? Math.max(chordM, (this.speedKmh(SPEED_WINDOW_S) / 3.6) * dtS) : chordM;
        }
      } else if (previous) {
        continue; // meme seconde ou heure qui recule : on garde la premiere ligne
      }
      this.points.push({ atMs: p.atMs, odoM });
      previous = p;
    }
  }

  get last(): OdoPoint | undefined {
    return this.points[this.points.length - 1];
  }

  /** Distance cumulee a l'instant `atMs` (interpolation lineaire), undefined hors de la periode couverte. */
  distanceAt(atMs: number): number | undefined {
    const first = this.points[0];
    const last = this.last;
    if (!first || !last || atMs < first.atMs || atMs > last.atMs) return undefined;
    let i = this.points.findIndex((p) => p.atMs >= atMs);
    if (i <= 0) return (this.points[0] as OdoPoint).odoM;
    const a = this.points[i - 1] as OdoPoint;
    const b = this.points[i] as OdoPoint;
    return a.odoM + ((b.odoM - a.odoM) * (atMs - a.atMs)) / (b.atMs - a.atMs);
  }

  /** Vitesse moyenne (km/h) sur les `windowS` dernieres secondes couvertes. */
  speedKmh(windowS: number): number {
    const last = this.last;
    if (!last) return 0;
    const from = this.points.find((p) => p.atMs >= last.atMs - windowS * 1000) ?? last;
    const dtS = (last.atMs - from.atMs) / 1000;
    return dtS > 0 ? ((last.odoM - from.odoM) / dtS) * 3.6 : 0;
  }
}

/**
 * Distance de jeu en direct : la derniere valeur exacte du fichier FIT, plus le chemin parcouru
 * depuis d'apres les positions du journal. undefined si le journal ne couvre pas l'instant du fichier.
 * Les mesures de puissance, cardio et cadence du fichier ne sont pas reprises : elles ont l'age du fichier.
 */
export function fuseProgress(fit: GameProgress, odometer: Odometer): GameProgress | undefined {
  const last = odometer.last;
  const atFit = odometer.distanceAt(fit.lastSampleMs);
  if (!last || atFit === undefined || last.atMs <= fit.lastSampleMs) return undefined;
  return {
    distanceM: fit.distanceM + (last.odoM - atFit),
    speedKmh: odometer.speedKmh(SPEED_WINDOW_S),
    trendSpeedKmh: odometer.speedKmh(TREND_WINDOW_S),
    lastSampleMs: last.atMs,
    ...(fit.rideStartMs !== undefined && { rideStartMs: fit.rideStartMs }),
  };
}
