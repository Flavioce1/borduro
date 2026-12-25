import { describe, expect, it } from "vitest";
import { formOf, intensityFactor, rideLoad, trainingLoad } from "../src/engine/load";
import { normalizedPower, rideStatsFromSamples, type RideStats } from "../src/history/rideStats";
import { buildRiderFacts, heartRateAtCp } from "../src/coach/rider";
import type { Sample } from "../src/types";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 30, 12);

/** Synthetic ride: one sample per second, power and heart rate given per second, 10 m/s. */
function ride(power: (t: number) => number, seconds: number, hr?: (t: number) => number): Sample[] {
  return Array.from({ length: seconds }, (_, t) => ({
    t,
    power: power(t),
    distanceM: t * 10,
    ...(hr && { hr: hr(t) }),
  }));
}

describe("rideStatsFromSamples", () => {
  it("adds up time, distance, work and average power", () => {
    const s = rideStatsFromSamples(ride(() => 200, 3600), NOW)!;
    expect(s.durationS).toBe(3600);
    expect(s.distanceKm).toBe(36);
    expect(s.workKJ).toBe(720); // 200 W × 3600 s
    expect(s.avgPowerW).toBe(200);
    expect(s.npW).toBe(200); // steady power: NP = average
  });

  it("weighs surges in normalized power", () => {
    // 1 min at 400 W, 1 min at 100 W, repeated for 20 min: average 250 W, NP clearly higher.
    const s = rideStatsFromSamples(ride((t) => (Math.floor(t / 60) % 2 === 0 ? 400 : 100), 1200), NOW)!;
    expect(s.avgPowerW).toBe(250);
    expect(s.npW).toBeGreaterThan(290);
  });

  it("leaves a stop out of the normalized power, as out of the duration", () => {
    const stop = (t: number) => t + (t >= 1800 ? 3600 : 0);
    const s = rideStatsFromSamples(ride(() => 250, 3600).map((p) => ({ ...p, t: stop(p.t) })), NOW)!;
    expect(s).toMatchObject({ durationS: 3600, avgPowerW: 250, npW: 250 });
    expect(rideLoad(s, 250)).toBeCloseTo(100);
  });

  it("gives no normalized power under 5 minutes", () => {
    expect(normalizedPower(new Array(299).fill(200))).toBeUndefined();
  });

  it("ignores a single-beat heart rate spike for the maximum", () => {
    const s = rideStatsFromSamples(ride(() => 200, 600, (t) => (t === 300 ? 225 : 150)), NOW)!;
    expect(s.maxHr).toBeLessThan(160);
    expect(s.avgHr).toBe(150);
  });

  it("keeps heart rate only for steady 1-minute blocks", () => {
    // 10 min at 250 W (HR 160), then 1 min at 400 W (HR 175): the jump block is left out.
    const s = rideStatsFromSamples(ride((t) => (t < 600 ? 250 : 400), 660, (t) => (t < 600 ? 160 : 175)), NOW)!;
    expect(s.hrBands).toEqual([[250, 9, 160]]); // the first block has no block before it
  });

  it("has no heart-rate fields without a heart-rate sensor", () => {
    const s = rideStatsFromSamples(ride(() => 200, 600), NOW)!;
    expect(s.avgHr).toBeUndefined();
    expect(s.maxHr).toBeUndefined();
    expect(s.hrBands).toBeUndefined();
  });

  it("returns undefined for an empty ride", () => {
    expect(rideStatsFromSamples([], NOW)).toBeUndefined();
  });
});

describe("training load", () => {
  it("scores one hour at CP as 100 points (TSS formula with CP as threshold)", () => {
    expect(rideLoad({ startMs: NOW, durationS: 3600, npW: 250 }, 250)).toBeCloseTo(100);
    expect(rideLoad({ startMs: NOW, durationS: 3600, avgPowerW: 125 }, 250)).toBeCloseTo(25);
    expect(rideLoad({ startMs: NOW, durationS: 3600 }, 250)).toBeUndefined();
    expect(intensityFactor({ startMs: NOW, durationS: 3600, npW: 225 }, 250)).toBeCloseTo(0.9);
  });

  it("runs the 7- and 42-day averages day by day", () => {
    // 60 points every day for 60 days: a steady rider, neither fresh nor tired.
    const rides = Array.from({ length: 60 }, (_, i) => ({ startMs: NOW - (59 - i) * DAY, load: 60 }));
    const l = trainingLoad(rides, NOW)!;
    expect(l.chronic).toBeCloseTo(60);
    expect(l.freshness).toBeCloseTo(0);
    // Doubling the load for the last week: fatigue rises much faster than fitness.
    const hard = trainingLoad(rides.map((r, i) => (i >= 53 ? { ...r, load: 120 } : r)), NOW)!;
    expect(hard.acute).toBeGreaterThan(hard.chronic);
    expect(formOf(hard.freshness)).toMatch(/tired/);
    // A week off: fatigue drops much faster than fitness.
    const rested = trainingLoad(rides, NOW + 7 * DAY)!;
    expect(rested.freshness).toBeGreaterThan(10);
    expect(formOf(rested.freshness)).toBe("fresh");
  });

  it("reads freshness bands", () => {
    expect(formOf(12)).toBe("fresh");
    expect(formOf(0)).toBe("normal");
    expect(formOf(-15)).toBe("tired");
    expect(formOf(-30)).toBe("very-tired");
  });
});

/** A ride summary as the profile keeps it. */
const stats = (daysAgo: number, extra: Partial<RideStats> = {}): RideStats => ({
  startMs: NOW - daysAgo * DAY,
  durationS: 3600,
  distanceKm: 30,
  npW: 200,
  avgPowerW: 190,
  curve: [{ windowS: 300, watts: 260 }],
  ...extra,
});

const model = { cp: 250, wPrime: 18_000 };
const curve = [
  { windowS: 5, watts: 812.4 },
  { windowS: 60, watts: 420.2 },
  { windowS: 300, watts: 310.6 },
  { windowS: 1200, watts: 265.1 },
];

describe("buildRiderFacts", () => {
  it("sums the last 7 and 28 days and finds the last hard ride", () => {
    const rides = [stats(1), stats(3, { npW: 230 }), stats(10), stats(20, { npW: 240 }), stats(40)];
    const f = buildRiderFacts({ model, curve, profileRides: 5, rides, nowMs: NOW });
    expect(f).toMatchObject({ cpW: 250, wPrimeKJ: 18, weekRides: 2, weekHours: 2, weekKm: 60, monthHours: 4, monthKm: 120 });
    expect(f.daysSinceHard).toBe(3); // NP 230 W = 0.92 × CP for an hour
    expect(f.newestRideDays).toBe(1);
    expect(f).toMatchObject({ best5sW: 812, best1minW: 420, best5minW: 311, best20minW: 265 });
  });

  it("leaves out what was ridden when the powers typed by the rider are above it", () => {
    // Critical power 250 W: 310 W for 5 minutes and 265 W for 20, typed. The only rides are easy ones.
    const easy = [{ windowS: 5, watts: 350 }, { windowS: 60, watts: 220 }, { windowS: 300, watts: 200 }, { windowS: 1200, watts: 180 }];
    const facts = buildRiderFacts({ model, curve: easy, profileRides: 2, rides: [stats(1)], nowMs: NOW });
    for (const best of ["best5sW", "best1minW", "best5minW", "best20minW"]) expect(facts).not.toHaveProperty(best);
    // A real best minute stays, with the best 5 seconds next to it.
    const sprinter = buildRiderFacts({ model, curve: [{ windowS: 5, watts: 900 }, { windowS: 60, watts: 450 }, ...easy.slice(2)], profileRides: 2, rides: [stats(1)], nowMs: NOW });
    expect(sprinter).toMatchObject({ best5sW: 900, best1minW: 450 });
    expect(sprinter).not.toHaveProperty("best20minW");
  });

  it("counts a short, very hard effort as a hard ride", () => {
    const f = buildRiderFacts({ model, curve, profileRides: 1, rides: [stats(2, { curve: [{ windowS: 300, watts: 290 }] })], nowMs: NOW });
    expect(f.daysSinceHard).toBe(2);
  });

  it("says nothing about freshness with less than 42 days of history", () => {
    const rides = Array.from({ length: 20 }, (_, i) => stats(i));
    expect(buildRiderFacts({ model, curve, profileRides: 20, rides, nowMs: NOW }).form).toBeUndefined();
  });

  it("says nothing about freshness when most recent riding has no power", () => {
    const rides = Array.from({ length: 60 }, (_, i) => stats(i, i < 30 ? { npW: undefined, avgPowerW: undefined } : {}));
    expect(buildRiderFacts({ model, curve, profileRides: 30, rides, nowMs: NOW }).form).toBeUndefined();
  });

  it("says nothing about freshness when the recent history has long holes", () => {
    // One ride months ago, then two weeks of riding: the averages would start from nothing.
    const rides = [stats(200), ...Array.from({ length: 8 }, (_, i) => stats(i * 2))];
    expect(buildRiderFacts({ model, curve, profileRides: 13, rides, nowMs: NOW }).form).toBeUndefined();
  });

  it("reads freshness going into today, from the rides up to yesterday", () => {
    const steady = Array.from({ length: 60 }, (_, i) => stats(i + 1, { npW: 190 }));
    expect(buildRiderFacts({ model, curve, profileRides: 60, rides: steady, nowMs: NOW }).form).toBe("normal");
    // A long, hard ride this morning does not change the band (it shows as daysSinceHard = 0).
    const today = buildRiderFacts({ model, curve, profileRides: 61, rides: [stats(0, { npW: 260, durationS: 4 * 3600 }), ...steady], nowMs: NOW });
    expect(today.form).toBe("normal");
    expect(today.daysSinceHard).toBe(0);
  });

  it("reads freshness when the history allows it", () => {
    // Regular hours, then a hard final week.
    const rides = Array.from({ length: 60 }, (_, i) => stats(i, { npW: i < 7 ? 250 : 190, durationS: i < 7 ? 7200 : 3600 }));
    expect(buildRiderFacts({ model, curve, profileRides: 60, rides, nowMs: NOW }).form).toMatch(/tired/);
  });

  it("measures heart rate at CP from steady blocks near CP only", () => {
    const rides = [
      stats(5, { hrBands: [[200, 30, 140], [250, 6, 165]] }),
      stats(9, { hrBands: [[240, 6, 161], [260, 2, 170], [300, 4, 180]] }),
    ];
    // 240, 250 and 260 W are within 5 % of 250 W: (6×165 + 6×161 + 2×170) / 14 = 164
    expect(heartRateAtCp(rides, 250, NOW)).toBe(164);
    // Not enough minutes near CP: no value rather than a guess.
    expect(heartRateAtCp([stats(5, { hrBands: [[250, 4, 165]] })], 250, NOW)).toBeUndefined();
    // Too old: fitness has changed since.
    expect(heartRateAtCp([stats(400, { hrBands: [[250, 30, 165]] })], 250, NOW)).toBeUndefined();
  });

  it("keeps the highest heart rate of the last two years", () => {
    const easy = [4, 5, 6].map((days) => stats(days, { maxHr: 150 }));
    const rides = [...easy, stats(3, { maxHr: 181 }), stats(100, { maxHr: 188 }), stats(900, { maxHr: 199 })];
    expect(buildRiderFacts({ model, curve, profileRides: 6, rides, nowMs: NOW }).maxHrSeen).toBe(188);
  });

  it("does not take the peak of a few easy rides for the rider's highest heart rate", () => {
    const seen = (rides: RideStats[]) => buildRiderFacts({ model, curve, profileRides: 1, rides, nowMs: NOW }).maxHrSeen;
    expect(seen([stats(3, { maxHr: 135 })])).toBeUndefined();
    // One hard ride is enough: 5 minutes well above CP.
    expect(seen([stats(3, { maxHr: 186, curve: [{ windowS: 300, watts: 300 }] })])).toBe(186);
  });

  it("summarizes the latest races", () => {
    const races = [
      { durationS: 3000, distanceM: 30_000, minBalancePercent: 2, bonked: true },
      { durationS: 3600, distanceM: 35_000, minBalancePercent: 30 },
      { durationS: 2400, distanceM: 25_000, minBalancePercent: 4, bonked: false },
      { durationS: 20, distanceM: 1_000, minBalancePercent: 100 }, // aborted start: left out
    ];
    const f = buildRiderFacts({ model, curve, profileRides: 1, rides: [], races, nowMs: NOW });
    expect(f).toMatchObject({ races: 3, raceMin: 50, raceKm: 30, racesEmptied: 2, racesBlewUp: 1 });
  });

  it("has no race fields without races, and zero totals without rides", () => {
    const f = buildRiderFacts({ model, curve, profileRides: 0, rides: [], nowMs: NOW });
    expect(f.races).toBeUndefined();
    expect(f).toMatchObject({ weekRides: 0, weekHours: 0, monthKm: 0 });
    expect(f.newestRideDays).toBeUndefined();
  });

  it("rounds the weight and leaves out a missing one", () => {
    expect(buildRiderFacts({ model, curve, profileRides: 0, rides: [], weightKg: 72.34, nowMs: NOW }).weightKg).toBe(72.3);
  });
});
