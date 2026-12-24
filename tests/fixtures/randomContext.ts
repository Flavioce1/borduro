import type { AnswerContext } from "../../src/coach/answer";
import type { RiderFacts } from "../../src/coach/rider";
import { buildCourse, STEP_M } from "../../src/race/course";
import type { NearbyRider } from "../../src/rivals/types";
import type { Reading } from "../../src/sensors/liveReadings";
import type { Random } from "./random";

/** One question of each kind, in both languages. */
export const QUESTIONS = [
  "can I attack?", "je peux attaquer ?", "can I attack at 320 watts?", "can I do 300 W for 2 minutes?", "il reste 5 km, je peux attaquer ?",
  "how am I doing?", "comment je suis ?", "should I bridge?", "je saute ?", "how strong is the rider ahead?", "how is the group?",
  "et le peloton ?", "what zone am I in?", "am I in zone 2?", "how long can I hold this?", "je tiens combien de temps ?",
  "how hard can I keep going for 10 minutes?", "what's ahead?", "should I drink?",
];

const maybe = <T>(r: Random, make: () => T): T | undefined => (r.chance(0.8) ? make() : undefined);

function reading(r: Random, min: number, max: number): Reading {
  const value = r.int(min * 10, max * 10) / 10;
  if (r.chance(0.6)) return { status: "ok", value, lastRaw: value, ageMs: r.int(0, 2900) };
  return r.pick<Reading>([
    { status: "missing" },
    { status: "stale", lastRaw: value, ageMs: r.int(3000, 600_000) },
    { status: "stale", lastRaw: value, ageMs: r.int(3000, 600_000), fileActive: true },
    { status: "aberrant", lastRaw: r.pick([65_535, -1, 5000]), ageMs: 0 },
  ]);
}

function riderFacts(r: Random, cp: number, wPrime: number): RiderFacts {
  return {
    cpW: Math.round(cp),
    wPrimeKJ: Math.round(wPrime / 100) / 10,
    best5sW: maybe(r, () => r.int(Math.round(cp * 1.5), 1500)),
    best1minW: maybe(r, () => r.int(Math.round(cp * 1.1), 900)),
    best5minW: maybe(r, () => r.int(Math.round(cp), 600)),
    best20minW: maybe(r, () => r.int(Math.round(cp * 0.9), 500)),
    profileRides: r.int(0, 400),
    newestRideDays: maybe(r, () => r.int(0, 300)),
    weekRides: r.int(0, 14),
    weekHours: r.int(0, 300) / 10,
    weekKm: r.int(0, 900),
    monthHours: r.int(0, 900) / 10,
    monthKm: r.int(0, 3000),
    daysSinceHard: maybe(r, () => r.int(0, 60)),
    hrAtCp: maybe(r, () => r.int(120, 190)),
    maxHrSeen: maybe(r, () => r.int(150, 210)),
    races: maybe(r, () => r.int(1, 20)),
    raceMin: maybe(r, () => r.int(5, 200)),
    raceKm: maybe(r, () => r.int(2, 150)),
    racesEmptied: maybe(r, () => r.int(0, 20)),
    racesBlewUp: maybe(r, () => r.int(0, 20)),
  };
}

const nearbyRider = (r: Random): NearbyRider => ({
  id: String(r.int(1, 1_000_000)),
  name: "A. Rider",
  gapS: r.int(-4000, 4000) / 10,
  powerW: maybe(r, () => r.int(0, 1500)),
  wkg: maybe(r, () => r.int(0, 200) / 10),
  hr: maybe(r, () => r.int(30, 210)),
  speedKmh: maybe(r, () => r.int(0, 700) / 10),
  ftpW: maybe(r, () => r.int(80, 450)),
  category: maybe(r, () => r.pick(["A+", "A", "B", "C", "D"] as const)),
});

/** A ride at any moment: any rider, any state of the reserve, sensors that work or not, a road and riders around, or none. */
export function randomContext(r: Random, nowMs = 1_766_000_000_000): AnswerContext {
  const cp = r.int(800, 4500) / 10;
  const wPrime = r.int(1000, 60_000);
  const power = () => r.next() * cp * 1.8;
  const speedKmh = maybe(r, () => r.pick([0, r.int(1, 30) / 10, r.int(50, 600) / 10]));
  const lengthM = r.int(2000, 40_000);
  let altitude = r.int(0, 500);
  const altM = Array.from({ length: Math.floor(lengthM / STEP_M) + 1 }, () => (altitude += r.pick([0, 0, 0.2, -0.2, 1, -1, 1.4])));
  const route = { name: "Made-up Loop", routeM: lengthM, leadinM: r.pick([0, 500]) };
  const profile = r.chance(0.5) ? buildCourse({ route, track: { fromM: 0, stepM: STEP_M, altM } }, []) : undefined;
  return {
    model: { cp, wPrime },
    power: reading(r, 0, cp * 1.8),
    hr: maybe(r, () => reading(r, 40, 210)),
    cadence: maybe(r, () => reading(r, 0, 130)),
    balanceJ: r.pick([wPrime, 0, -r.int(0, wPrime), r.int(0, wPrime), r.int(0, wPrime)]),
    avg30s: maybe(r, power),
    avg3min: maybe(r, power),
    avg5min: maybe(r, power),
    balanceTrend: maybe(r, () => r.next() * 60 - 40),
    hrDriftPct: maybe(r, () => r.next() * 30 - 10),
    weightKg: maybe(r, () => r.int(400, 1200) / 10),
    mode: r.pick(["race", "ride"]),
    rider: maybe(r, () => riderFacts(r, cp, wPrime)),
    speedKmh,
    elapsedS: maybe(r, () => r.int(0, 20_000)),
    doneM: maybe(r, () => r.int(0, 100_000)),
    gradePct: maybe(r, () => r.next() * 30 - 15),
    defaultDeltaW: maybe(r, () => r.int(20, 300)),
    progress: maybe(r, () => ({ remainingM: r.pick([0, 1, r.int(1, 2000), r.int(1000, 60_000)]), speedKmh: speedKmh ?? 30 })),
    ...(profile && { course: { profile, positionM: r.int(0, lengthM), estimated: r.chance(0.2) } }),
    rivals: maybe(r, () => ({ updatedAtMs: nowMs - r.pick([0, 3000, 20_000]), source: "sauce" as const, nearby: r.list(12, () => nearbyRider(r)) })),
    nowMs,
    language: r.pick(["en", "fr"]),
  };
}
