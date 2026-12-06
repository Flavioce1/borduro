import { describe, expect, it } from "vitest";
import { fuseProgress, Odometer, parseLogPositions, type PositionPoint } from "../src/race/zwiftOdometer";

const NOW = new Date(2026, 11, 6, 10, 30, 0).getTime();
const at = (h: number, m: number, s: number) => new Date(2026, 11, 6, h, m, s).getTime();
/** Position en centimetres, deplacement le long de x. */
const p = (atMs: number, xM: number): PositionPoint => ({ atMs, x: xM * 100, y: 0, z: 0 });

describe("parseLogPositions", () => {
  it("lit l'heure et la position des lignes FPS, ignore le reste", () => {
    const log = [
      "[10:26:10] [Route] Hit checkpoint 50 out of 285 on route: \"  Tair Dringfa Fechan\"",
      "[10:26:10] FPS 162.16, -301810, 26262, 196736",
      "[10:26:16] [INFO] Auxiliary Controller attempting to connect",
      "[10:26:18] FPS 165.75, -304634, 26517, 194522",
    ].join("\n");
    expect(parseLogPositions(log, NOW)).toEqual([
      { atMs: at(10, 26, 10), x: -301810, y: 26262, z: 196736 },
      { atMs: at(10, 26, 18), x: -304634, y: 26517, z: 194522 },
    ]);
  });

  it("date de la veille une heure situee dans le futur (sortie commencee avant minuit)", () => {
    const [point] = parseLogPositions("[23:59:50] FPS 60.0, 0, 0, 0", new Date(2026, 11, 7, 0, 0, 10).getTime());
    expect(point?.atMs).toBe(new Date(2026, 11, 6, 23, 59, 50).getTime());
  });
});

describe("Odometer", () => {
  it("additionne les segments en metres (positions en centimetres)", () => {
    const odo = new Odometer([p(at(10, 0, 0), 0), p(at(10, 0, 8), 60), p(at(10, 0, 16), 130)]);
    expect(odo.last?.odoM).toBeCloseTo(130);
    expect(odo.distanceAt(at(10, 0, 4))).toBeCloseTo(30);
    expect(odo.speedKmh(30)).toBeCloseTo((130 / 16) * 3.6);
  });

  it("ignore un saut impossible (arrivee dans le monde du jeu)", () => {
    const odo = new Odometer([p(at(10, 0, 0), 0), p(at(10, 0, 10), 4000), p(at(10, 0, 18), 4060)]);
    expect(odo.last?.odoM).toBeCloseTo(60);
  });

  it("complete un trou du journal avec la vitesse d'avant quand la corde est plus courte", () => {
    const odo = new Odometer([
      p(at(10, 0, 0), 0),
      p(at(10, 0, 8), 80),
      p(at(10, 0, 16), 160), // 10 m/s
      p(at(10, 1, 56), 600), // 100 s sans ligne, corde de 440 m seulement (virages)
    ]);
    expect(odo.last?.odoM).toBeCloseTo(160 + 1000);
  });

  it("ne connait pas la distance hors de la periode couverte", () => {
    const odo = new Odometer([p(at(10, 0, 0), 0), p(at(10, 0, 8), 60)]);
    expect(odo.distanceAt(at(9, 59, 0))).toBeUndefined();
    expect(odo.distanceAt(at(10, 1, 0))).toBeUndefined();
  });
});

describe("fuseProgress", () => {
  const fit = {
    distanceM: 4161,
    speedKmh: 30,
    trendSpeedKmh: 29,
    lastSampleMs: at(10, 18, 49),
    rideStartMs: at(10, 8, 42),
    lastPowerW: 140,
  };

  it("ajoute au fichier FIT le chemin parcouru depuis, d'apres le journal", () => {
    const odo = new Odometer([p(at(10, 18, 41), 0), p(at(10, 18, 57), 160), p(at(10, 25, 0), 3790)]);
    const live = fuseProgress(fit, odo);
    expect(live?.distanceM).toBeCloseTo(4161 + 3790 - 80);
    expect(live?.lastSampleMs).toBe(at(10, 25, 0));
    expect(live?.rideStartMs).toBe(fit.rideStartMs);
    // La puissance du fichier a l'age du fichier : elle n'est pas reprise.
    expect(live).not.toHaveProperty("lastPowerW");
  });

  it("renonce si le journal ne couvre pas l'instant du fichier", () => {
    const odo = new Odometer([p(at(10, 20, 0), 0), p(at(10, 25, 0), 2500)]);
    expect(fuseProgress(fit, odo)).toBeUndefined();
  });
});
