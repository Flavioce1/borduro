import type { Sample } from "../../src/types";

/**
 * Excerpts of real Zwift logs (game version 1.126, December 2026), trimmed to the route lines and a few checkpoints.
 * Only the date of the "Log Time" header is changed; the lines are otherwise as the game wrote them. Route names and
 * numbers are the game's own.
 *
 * The ride metres at each logged time come from the ride files of the same rides (rounded to the metre); between
 * two of them the made-up samples below ride at a steady speed.
 */

/**
 * Douce France, a loop whose lead-in runs on the loop: the game's finish came at 24,293 ride metres, 525 m before
 * lead-in + length (24,818). The rider was placed 158 m before checkpoint 0.
 */
export const DOUCE_FRANCE_LOG = [
  "[10:13:14] Log Time: 10:13:14 2026-03-14",
  "[10:14:33] INFO LEVEL: [Route] Setting Route:   Douce France",
  "[10:14:33] INFO LEVEL: [Route] RouteComputer route-set routeHash=986252325 worldId=10 route=  Douce France",
  "[10:14:33] INFO LEVEL: [Route] Route stats: 2400443.000000cm long with 81321.703125cm leadin and 13338.891602cm ascent",
  "[10:15:35] INFO LEVEL: [Route] RouteProgressInfo() Found hit checkpoint 0 while moving, road ID 26 road time 0.5070152 direction REVERSE",
  "[10:15:35] INFO LEVEL: [Route] RouteProgressInfo() Found Start Position on Route:   Douce France, 0",
  "[10:17:13] INFO LEVEL: [Route] RouteProgressInfo() Completed Leadin:   Douce France, 68",
  '[10:17:14] [Route] Hit checkpoint 1 out of 232 on route: "  Douce France"',
  '[10:17:34] [Route] Hit checkpoint 2 out of 232 on route: "  Douce France"',
  '[10:27:37] [Route] Hit checkpoint 50 out of 232 on route: "  Douce France"',
  '[10:38:21] [Route] Hit checkpoint 100 out of 232 on route: "  Douce France"',
  '[10:47:31] [Route] Hit checkpoint 150 out of 232 on route: "  Douce France"',
  '[10:57:16] [Route] Hit checkpoint 200 out of 232 on route: "  Douce France"',
  '[11:06:21] [Route] Hit checkpoint 230 out of 232 on route: "  Douce France"',
  '[11:06:33] [Route] Hit checkpoint 231 out of 232 on route: "  Douce France"',
  "[11:06:33] INFO LEVEL: [Route] Route complete (checkpoints hit: 1.00%)",
  '[11:06:33] [Route] Hit checkpoint 232 out of 232 on route: "  Douce France"',
  "[11:06:33] INFO LEVEL: [Route] RouteProgressInfo() Crossed finish line,   Douce France",
  "[11:07:10] INFO LEVEL: still riding",
].join("\n");

/** First record of the Douce France ride file, and ride metres at logged times. */
export const DOUCE_FRANCE_START = "10:14:55";
export const DOUCE_FRANCE_RIDE: [string, number][] = [
  ["10:14:55", 0],
  ["10:15:35", 158],
  ["10:17:13", 843],
  ["10:17:14", 849],
  ["10:17:34", 947],
  ["10:27:37", 5703],
  ["10:38:21", 10957],
  ["10:47:31", 15986],
  ["10:57:16", 21123],
  ["11:06:21", 24194],
  ["11:06:33", 24293],
  ["11:07:10", 24600],
];

/** Kappa Quest, a 3.3 km lead-in: the game's finish came at 12,419 ride metres, lead-in + length giving 12,381. */
export const KAPPA_QUEST_LOG = [
  "[11:48:12] Log Time: 11:48:12 2026-03-10",
  "[16:28:12] INFO LEVEL: [Route] Setting Route:   Kappa Quest",
  "[16:28:12] INFO LEVEL: [Route] RouteComputer route-set routeHash=1562187590 worldId=9 route=  Kappa Quest",
  "[16:28:12] INFO LEVEL: [Route] Route stats: 908559.937500cm long with 329580.000000cm leadin and 13980.000000cm ascent",
  "[16:28:13] INFO LEVEL: [Route] RouteProgressInfo() Found Start Position on Route:   Kappa Quest, 49",
  "[16:43:49] INFO LEVEL: [Route] RouteProgressInfo() Completed Leadin:   Kappa Quest, 389",
  '[16:43:50] [Route] Hit checkpoint 1 out of 57 on route: "  Kappa Quest"',
  '[16:44:05] [Route] Hit checkpoint 2 out of 57 on route: "  Kappa Quest"',
  '[16:50:09] [Route] Hit checkpoint 20 out of 57 on route: "  Kappa Quest"',
  '[16:59:43] [Route] Hit checkpoint 40 out of 57 on route: "  Kappa Quest"',
  '[17:10:44] [Route] Hit checkpoint 56 out of 57 on route: "  Kappa Quest"',
  "[17:10:49] INFO LEVEL: [Route] Route complete (checkpoints hit: 1.00%)",
  '[17:10:49] [Route] Hit checkpoint 57 out of 57 on route: "  Kappa Quest"',
  "[17:10:49] INFO LEVEL: [Route] RouteProgressInfo() Crossed finish line,   Kappa Quest",
  "[17:11:30] INFO LEVEL: still riding",
].join("\n");

export const KAPPA_QUEST_START = "16:28:16";
export const KAPPA_QUEST_RIDE: [string, number][] = [
  ["16:28:16", 0],
  ["16:43:49", 3349],
  ["16:43:50", 3359],
  ["16:44:05", 3512],
  ["16:50:09", 7103],
  ["16:59:43", 10235],
  ["17:10:44", 12372],
  ["17:10:49", 12419],
  ["17:11:30", 12700],
];

/** Local time of a clock reading on a date (yyyy, m (1-12), d). */
export const clockMs = (y: number, m: number, d: number, hms: string): number => {
  const [h, mi, s] = hms.split(":").map(Number) as [number, number, number];
  return new Date(y, m - 1, d, h, mi, s).getTime();
};

/** 1 Hz samples riding through the given [clock, ride metres] points at a steady speed between them. */
export function samplesThrough(points: readonly [string, number][], startMs: number, y: number, m: number, d: number): Sample[] {
  const at = points.map(([c, dM]) => ({ t: (clockMs(y, m, d, c) - startMs) / 1000, d: dM }));
  const samples: Sample[] = [];
  const end = (at[at.length - 1] as { t: number }).t;
  let j = 0;
  for (let t = 0; t <= end; t++) {
    while (j < at.length - 2 && (at[j + 1] as { t: number }).t < t) j++;
    const a = at[j] as { t: number; d: number };
    const b = at[j + 1] as { t: number; d: number };
    const f = b.t > a.t ? Math.min(Math.max((t - a.t) / (b.t - a.t), 0), 1) : 0;
    samples.push({ t, power: 200, distanceM: a.d + (b.d - a.d) * f });
  }
  return samples;
}
