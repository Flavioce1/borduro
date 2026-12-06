import { VirtualRide, type RideParams } from "../../src/game/virtualSpeed";
import type { Sample } from "../../src/types";
import { GAME_PHYSICS } from "./syntheticRide";

/**
 * A made-up route and rides on it, no real data: a lead-in, then a 10 km loop with one climb and one descent, plus
 * a point-to-point route whose finish climbs. The "game" is the road-cycling model with its own hidden parameters
 * (see syntheticRide.ts), so the app has to calibrate against it.
 */

export const LEADIN_M = 1000;
export const LOOP_M = 10_000;

/** The loop: flat to 3 km, 5 % to 4.5 km, flat to 5 km, -5 % to 6.5 km, flat back to the start. Altitude in metres. */
export function loopAltitude(routeM: number): number {
  const r = ((routeM % LOOP_M) + LOOP_M) % LOOP_M;
  if (r < 3000) return 10;
  if (r < 4500) return 10 + 0.05 * (r - 3000);
  if (r < 5000) return 85;
  if (r < 6500) return 85 - 0.05 * (r - 5000);
  return 10;
}

/** The lead-in rises 5 m to the start of the loop, which sits at 10 m. */
export const leadinAltitude = (rideM: number) => 5 + (5 * Math.min(Math.max(rideM, 0), LEADIN_M)) / LEADIN_M;

/** Altitude along a ride on the loop route with the lead-in, in ride metres. */
export const loopRideAltitude = (rideM: number, leadinM = LEADIN_M) => (rideM < leadinM ? leadinAltitude((rideM / leadinM) * LEADIN_M) : loopAltitude(rideM - leadinM));

export const FINISH_ROUTE_M = 12_000;
/** A point-to-point route: flat for 10 km, then the last 2 km climb at 4 %. */
export const finishAltitude = (rideM: number) => (rideM < 10_000 ? 50 : 50 + 0.04 * Math.min(rideM - 10_000, 2000));

/** Deterministic pseudo-random numbers. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 2 ** 32;
    return s / 2 ** 32;
  };
}

/**
 * A 1 Hz ride file over a road given by its altitude, ridden at a steady power with a little noise, as the game
 * would write it: power, speed, distance, altitude rounded to the FIT resolution (0.2 m).
 */
export function rideOnRoad(
  altitude: (rideM: number) => number,
  options: { distanceM: number; powerW?: number; seed?: number; physics?: RideParams; noiseM?: number },
): Sample[] {
  const { distanceM, powerW = 230, seed = 3, physics = GAME_PHYSICS, noiseM = 0 } = options;
  const rnd = random(seed);
  const game = new VirtualRide({ ...physics });
  const grade = (d: number) => (altitude(d + 5) - altitude(d - 5)) * 10;
  const samples: Sample[] = [];
  for (let t = 0; game.distanceM <= distanceM && t < 86_400; t++) {
    const power = Math.max(0, Math.round(powerW + 20 * (rnd() - 0.5)));
    samples.push({
      t,
      power,
      speedKmh: game.speedMs * 3.6,
      distanceM: game.distanceM,
      altitudeM: Math.round((altitude(game.distanceM) + noiseM * (rnd() - 0.5)) * 5) / 5,
    });
    for (let k = 0; k < 10; k++) game.step(power, grade(game.distanceM), 0.1);
  }
  return samples;
}
