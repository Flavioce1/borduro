import { VirtualRide, type RideParams } from "../../src/game/virtualSpeed";
import type { Sample } from "../../src/types";

/**
 * A synthetic, Zwift-like ride: made-up rider, made-up course, no real data.
 *
 * The "game" runs the same equations with its own hidden parameters, which differ from Borduro's
 * defaults (lighter drag, heavier bike, no drivetrain loss) and include stretches of draft, as in a
 * group. It writes a 1 Hz ride file like the game's: power, speed, distance, altitude.
 */
export const GAME_PHYSICS: RideParams = {
  riderKg: 72,
  bikeKg: 9,
  cda: 0.27,
  crr: 0.0045,
  airDensity: 1.225,
  drivetrainEfficiency: 1,
};

/** Draft lowers the drag by this share while riding in a group. */
const DRAFT_SAVING = 0.3;

/** Deterministic pseudo-random numbers. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 2 ** 32;
    return s / 2 ** 32;
  };
}

/** Rolling course: grade in percent as a function of distance, between about -6 % and +9 %. */
export function courseGrade(distanceM: number): number {
  const km = distanceM / 1000;
  return 1.5 + 4 * Math.sin(km * 1.3) + 2.5 * Math.sin(km * 3.7 + 1) + 1.2 * Math.sin(km * 9.1 + 2);
}

export function syntheticRide(options: { seconds?: number; seed?: number; draft?: boolean } = {}): Sample[] {
  const { seconds = 3600, seed = 7, draft = true } = options;
  const rnd = random(seed);
  const game = new VirtualRide({ ...GAME_PHYSICS });
  let altitude = 100;
  let target = 220;
  const samples: Sample[] = [];
  for (let t = 0; t <= seconds; t++) {
    const grade = courseGrade(game.distanceM);
    // Effort changes every 30 s; the rider pushes harder uphill and eases off downhill.
    if (t % 30 === 0) target = 170 + 140 * rnd();
    const power = Math.max(0, Math.round(target + 12 * grade + 25 * (rnd() - 0.5)));
    samples.push({
      t,
      power,
      speedKmh: game.speedMs * 3.6,
      distanceM: game.distanceM,
      altitudeM: Math.round(altitude * 5) / 5, // FIT altitude resolution: 0.2 m
    });
    // In a group for 10 minutes out of every 25.
    const inGroup = draft && t % 1500 >= 600 && t % 1500 < 1200;
    game.params.cda = GAME_PHYSICS.cda * (inGroup ? 1 - DRAFT_SAVING : 1);
    const before = game.distanceM;
    for (let k = 0; k < 10; k++) game.step(power, courseGrade(game.distanceM), 0.1);
    altitude += (game.distanceM - before) * Math.sin(Math.atan(grade / 100));
  }
  return samples;
}
