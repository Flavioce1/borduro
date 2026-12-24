import { describe, expect, it } from "vitest";
import { buildRiderFacts } from "../src/coach/rider";
import { formOf } from "../src/engine/load";
import { buildProgress, PROGRESS_WEEKS } from "../src/history/progress";
import type { RideStats } from "../src/history/rideStats";

const DAY = 86_400_000;
const CP = 250;
/** A Thursday at noon. */
const NOW = new Date(2026, 11, 24, 12).getTime();
const daysAgo = (n: number) => new Date(2026, 11, 24 - n, 10).getTime();

const ride = (ago: number, extra: Partial<RideStats> = {}): RideStats => ({
  startMs: daysAgo(ago), durationS: 3600, npW: CP, avgPowerW: CP, curve: [{ windowS: 300, watts: 300 }], ...extra,
});
/** One hour at CP (load 100) every other day, from `from` days ago to yesterday. */
const steady = (from: number) => Array.from({ length: Math.ceil(from / 2) }, (_, i) => ride(from - 2 * i));

describe("rider progress", () => {
  it("adds up each calendar week, the current one included", () => {
    const p = buildProgress([...steady(121), ride(0)], CP, NOW);
    expect(p.weeks).toHaveLength(PROGRESS_WEEKS);
    expect(p.weeks.every((w) => new Date(w.startMs).getDay() === 1 && new Date(w.startMs).getHours() === 0)).toBe(true);
    // Monday 21 to Thursday 24: rides 3 and 1 days ago, and today's.
    expect(p.weeks.at(-1)).toMatchObject({ startMs: new Date(2026, 11, 21).getTime(), rides: 3, hours: 3, ridesWithoutPower: 0 });
    expect(p.weeks.at(-1)!.load).toBeCloseTo(300);
    expect(p.weeks.reduce((s, w) => s + w.rides, 0)).toBe([...steady(121), ride(0)].filter((r) => r.startMs >= p.weeks[0]!.startMs).length);
  });

  it("ends on the freshness the coach is told", () => {
    // A heavy last week on a steady base.
    const rides = [...steady(121), ...[2, 4, 6].map((d) => ride(d, { durationS: 3 * 3600 }))];
    const p = buildProgress(rides, CP, NOW);
    const today = p.days.at(-1)!;
    const facts = buildRiderFacts({ model: { cp: CP, wPrime: 20_000 } as never, curve: [], profileRides: 1, rides, nowMs: NOW });
    expect(facts.form).toBeDefined();
    expect(formOf(today.chronic! - today.acute!)).toBe(facts.form);
    expect(today.acute!).toBeGreaterThan(today.chronic!);
    expect(p.weeks.at(-1)).toMatchObject({ chronic: today.chronic, acute: today.acute });
    expect(p.gap).toBeUndefined();
  });

  it("draws no fitness or fatigue before six weeks of history", () => {
    const p = buildProgress(steady(31), CP, NOW);
    expect(p.gap).toBe("short-history");
    expect(p.days.every((d) => d.chronic === undefined && d.acute === undefined)).toBe(true);
    // No empty weeks before the first ride: they would read as weeks off.
    expect(p.weeks).toHaveLength(5);
    expect(p.weeks[0]!.rides).toBeGreaterThan(0);
    expect(p.records).toBeUndefined();
  });

  it("starts the lines six weeks after the first ride", () => {
    const p = buildProgress(steady(61), CP, NOW);
    const first = p.days.find((d) => d.chronic !== undefined)!;
    expect((first.endMs - daysAgo(61)) / DAY).toBeGreaterThan(41);
    expect((first.endMs - daysAgo(61)) / DAY).toBeLessThan(43);
    expect(p.days.at(-1)!.chronic).toBeDefined();
  });

  it("leaves a hole after weeks without riding", () => {
    const p = buildProgress([...steady(200).filter((r) => r.startMs < daysAgo(30)), ride(1)], CP, NOW);
    expect(p.gap).toBe("few-weeks");
    expect(p.days.at(-1)!.chronic).toBeUndefined();
    expect(p.days[0]!.chronic).toBeDefined();
    expect(p.weeks.at(-3)).toMatchObject({ rides: 0, load: 0 });
  });

  it("counts rides without power, and gives no load to a week that has nothing else", () => {
    const noPower = { npW: undefined, avgPowerW: undefined, curve: [] };
    const p = buildProgress(steady(121).map((r) => (r.startMs > daysAgo(35) ? { ...r, ...noPower } : r)), CP, NOW);
    expect(p.gap).toBe("no-power");
    expect(p.weeks.at(-2)!.load).toBeUndefined();
    expect(p.weeks.at(-2)!.ridesWithoutPower).toBe(p.weeks.at(-2)!.rides);
    expect(p.weeks[0]!.ridesWithoutPower).toBe(0);
  });

  it("keeps the records that beat every earlier ride", () => {
    const best = (ago: number, watts: number, windowS = 300) => ride(ago, { curve: [{ windowS, watts }] });
    const p = buildProgress([...steady(121), best(20, 320), best(10, 331.4), best(5, 331)], CP, NOW);
    expect(p.records).toEqual([{ windowS: 300, watts: 331, gainW: 11, dateMs: daysAgo(10) }]);
    // An older best still stands, and a duration never ridden before is no record.
    expect(buildProgress([best(150, 400), ...steady(121), best(10, 331), best(9, 700, 5)], CP, NOW).records).toEqual([]);
  });

  it("copes with no ride at all, and with rides dated in the future", () => {
    expect(buildProgress([], CP, NOW)).toEqual({ weeks: [], days: [], gap: "short-history" });
    expect(buildProgress([ride(-3)], CP, NOW).weeks).toEqual([]);
  });
});
