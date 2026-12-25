import { describe, expect, it } from "vitest";
import { buildLiveFacts, cautions, effortPower, zoneName, zoneOf, zoneRange, type LiveFacts } from "../src/coach/live";
import type { RiderFacts } from "../src/coach/rider";
import { RaceSession } from "../src/live/session";
import { fileReadings, progressFromSamples, recentGrade } from "../src/race/gameProgress";
import { LiveDistance } from "../src/race/liveDistance";
import type { Sample } from "../src/types";

const model = { cp: 250, wPrime: 20_000 };

/** Feeds `seconds` of 1 Hz power (and heart rate) into a session, from time `from`. */
function ride(session: RaceSession, from: number, seconds: number, power: number, hr?: number) {
  for (let t = from; t < from + seconds; t++) {
    session.addPower(power, t);
    if (hr !== undefined) session.addHr(hr, t);
  }
}

describe("RaceSession: heart rate and reserve trend", () => {
  it("averages heart rate and refuses a window with a gap", () => {
    const s = new RaceSession(model);
    ride(s, 0, 120, 200, 150);
    expect(s.averageHr(60)).toBe(150);
    // 30 s without heart rate: the last minute is no longer covered.
    for (let t = 120; t < 150; t++) s.addPower(200, t);
    s.addHr(152, 150);
    expect(s.averageHr(60)).toBeUndefined();
  });

  it("ignores implausible heart rates", () => {
    const s = new RaceSession(model);
    s.addHr(12, 1);
    s.addHr(300, 2);
    expect(s.averageHr(10)).toBeUndefined();
  });

  it("measures heart-rate drift against minutes 5–10 at a comparable effort", () => {
    const s = new RaceSession(model);
    ride(s, 0, 600, 200, 140);
    ride(s, 600, 1200, 200, 140);
    expect(s.hrDriftPercent()).toBeCloseTo(0);
    ride(s, 1800, 300, 200, 154);
    expect(s.hrDriftPercent()).toBeCloseTo(10);
  });

  it("does not take an easier or harder effort for a drift", () => {
    // Published heart rate at a given power, without any drift: Dunst et al. 2024, table 2 (60, 90 and 120 rpm).
    for (const [slope, atRest] of [[0.39, 69.1], [0.37, 79.91], [0.32, 101.59]] as const) {
      for (const [before, now] of [[240, 201], [220, 200], [200, 220], [200, 239]] as const) {
        const s = new RaceSession(model);
        ride(s, 0, 900, before, atRest + slope * before);
        ride(s, 900, 300, now, atRest + slope * now);
        expect(Math.abs(s.hrDriftPercent() as number)).toBeLessThan(2.5);
      }
    }
  });

  it("still sees a real drift when the power has changed", () => {
    const hrAt = (power: number) => 79.91 + 0.37 * power;
    for (const now of [201, 239]) {
      const s = new RaceSession(model);
      ride(s, 0, 900, 220, hrAt(220));
      ride(s, 900, 300, now, 1.12 * hrAt(now));
      expect(s.hrDriftPercent()).toBeGreaterThan(10);
      expect(s.hrDriftPercent()).toBeLessThan(14);
    }
  });

  it("gives no drift when the effort changed a lot, or without the baseline", () => {
    const s = new RaceSession(model);
    ride(s, 0, 900, 200, 140);
    ride(s, 900, 300, 300, 170); // 50 % harder: heart rate is higher for another reason
    expect(s.hrDriftPercent()).toBeUndefined();
    const noHr = new RaceSession(model);
    ride(noHr, 0, 900, 200);
    expect(noHr.hrDriftPercent()).toBeUndefined();
  });

  it("keeps the drift of the whole ride when the strap drops out in minutes 5 to 10", () => {
    const driftWithout = (seconds: number) => {
      const s = new RaceSession(model);
      ride(s, 0, 420, 200, 140);
      ride(s, 420, seconds, 200);
      ride(s, 420 + seconds, 900 - 420 - seconds, 200, 140);
      ride(s, 900, 300, 200, 154);
      return s.hrDriftPercent();
    };
    expect(driftWithout(40)).toBeCloseTo(10);
    // More than a minute of the five: they do not say what the heart rate was.
    expect(driftWithout(90)).toBeUndefined();
  });

  it("reports how fast the reserve drains or refills", () => {
    const s = new RaceSession(model);
    ride(s, 0, 30, 200);
    expect(s.balanceTrendPercent()).toBeUndefined(); // less than a minute
    ride(s, 30, 60, 350); // 100 W over CP for a minute: −6 kJ, −30 points of 20 kJ
    expect(s.balanceTrendPercent()).toBeCloseTo(-30, 0);
    expect(s.elapsedS).toBe(89);
  });
});

describe("gradient from the game file", () => {
  const climb = (n: number): Sample[] =>
    Array.from({ length: n }, (_, i) => ({ t: i, power: 250, distanceM: i * 5, altitudeM: i * 5 * 0.06 }));

  it("measures the gradient of the last 200 m", () => {
    expect(recentGrade(climb(60))).toBe(6);
    expect(progressFromSamples(Date.UTC(2026, 11, 6), climb(60))).toMatchObject({ gradePct: 6, fileSampleMs: Date.UTC(2026, 11, 6) + 59_000 });
  });

  it("gives none without altitude or with less than 200 m", () => {
    expect(recentGrade(climb(30))).toBeUndefined();
    expect(recentGrade(climb(60).map(({ altitudeM: _, ...s }) => s))).toBeUndefined();
  });

  it("keeps the gradient and the time of its record in the live estimate", () => {
    const live = new LiveDistance();
    const start = Date.UTC(2026, 11, 6);
    const progress = progressFromSamples(start, climb(60))!;
    live.onFit(progress);
    const estimate = live.estimate(progress.lastSampleMs + 5000)!;
    expect(estimate.gradePct).toBe(6);
    expect(estimate.fileSampleMs).toBe(progress.lastSampleMs);
  });
});

describe("readings from the game file", () => {
  const start = Date.UTC(2026, 11, 6);
  const ride: Sample[] = Array.from({ length: 30 }, (_, i) => ({ t: i, power: 240, hr: 150, cadence: 90, distanceM: i * 9 }));

  it("keeps power, heart rate and cadence in the live estimate", () => {
    const live = new LiveDistance();
    const progress = progressFromSamples(start, ride)!;
    live.onFit(progress);
    const estimate = live.estimate(progress.lastSampleMs + 30_000)!;
    expect(estimate).toMatchObject({ lastPowerW: 240, lastHr: 150, lastCadence: 90, fileSampleMs: progress.lastSampleMs });
    expect(fileReadings(estimate, progress.lastSampleMs + 30_000)).toEqual({ powerW: 240, hr: 150, cadence: 90 });
  });

  it("judges their age by the file record, not by the fresh estimate", () => {
    const live = new LiveDistance();
    const progress = progressFromSamples(start, ride)!;
    live.onFit(progress);
    const now = progress.lastSampleMs + 100_000;
    const estimate = live.estimate(now);
    if (estimate) expect(fileReadings(estimate, now)).toBeUndefined();
    expect(fileReadings({ ...progress, lastSampleMs: now }, now)).toBeUndefined();
  });

  it("gives none without power", () => {
    const progress = progressFromSamples(start, ride.map(({ power: _, ...s }) => ({ ...s, power: Number.NaN })))!;
    expect(fileReadings(progress, progress.lastSampleMs)).toBeUndefined();
  });
});

describe("zones", () => {
  it("places a power in Coggan's zones relative to CP", () => {
    expect(zoneOf(130, 250)).toBe(1);
    expect(zoneOf(180, 250)).toBe(2);
    expect(zoneOf(220, 250)).toBe(3);
    expect(zoneOf(250, 250)).toBe(4);
    expect(zoneOf(290, 250)).toBe(5);
    expect(zoneOf(400, 250)).toBe(6);
    expect(zoneName(2)).toBe("endurance");
    expect(zoneName(5, "fr")).toBe("PMA");
    expect(zoneRange(2, 250)).toEqual({ fromW: 138, toW: 188 });
    expect(zoneRange(6, 250)).toEqual({ fromW: 300 });
  });

  it("describes the effort with the steadiest average available", () => {
    expect(effortPower({ balancePercent: 50, powerW: 400, avg30sW: 300, avg3minW: 260 })).toBe(260);
    expect(effortPower({ balancePercent: 50, powerW: 400, avg30sW: 300 })).toBe(300);
  });
});

const rider: RiderFacts = {
  cpW: 250, wPrimeKJ: 20, profileRides: 30, weekRides: 3, weekHours: 4, weekKm: 120, monthHours: 15, monthKm: 450,
  hrAtCp: 165, maxHrSeen: 190,
};

describe("cautions", () => {
  const base: LiveFacts = { balancePercent: 60, powerW: 240, avg30sW: 240, avg3minW: 240, avg5minW: 240 };

  it("flags a heart rate close to the highest seen", () => {
    expect(cautions({ ...base, hr: 185 }, rider)).toEqual(["hr-near-max"]);
    expect(cautions({ ...base, hr: 183 }, rider)).toEqual([]);
  });

  it("flags a threshold heart rate while riding easy (heat, illness, fatigue)", () => {
    const easy = { ...base, powerW: 180, avg30sW: 180, avg3minW: 180, avg5minW: 180 };
    expect(cautions({ ...easy, hr: 166 }, rider)).toEqual(["hr-high-for-power"]);
    expect(cautions({ ...easy, hr: 150 }, rider)).toEqual([]);
    // Right after a hard effort the 30-second power is still high: heart rate has not caught up, no alarm.
    expect(cautions({ ...easy, avg30sW: 320, hr: 170 }, rider)).toEqual([]);
  });

  it("flags a large drift", () => {
    expect(cautions({ ...base, hr: 160, hrDriftPct: 12 }, rider)).toEqual(["cardiac-drift"]);
  });

  it("says nothing without heart rate or without the history to judge it", () => {
    expect(cautions(base, rider)).toEqual([]);
    expect(cautions({ ...base, hr: 189 }, { ...rider, maxHrSeen: undefined, hrAtCp: undefined })).toEqual([]);
  });
});

describe("buildLiveFacts", () => {
  const ok = (value: number) => ({ status: "ok" as const, value });

  it("rounds the measurements and keeps distance and time", () => {
    const f = buildLiveFacts({
      power: ok(251.4), hr: ok(161.6), cadence: ok(88.2), balancePercent: 63.7, balanceTrend: -4.26,
      avg30s: 249.6, avg3min: 240.2, avg5min: 238.9, hrDriftPct: 4.4, speedKmh: 38.26, elapsedS: 1520.4,
      doneM: 12_340, remainingM: 7_650, remainingS: 712.2, gradePct: 3.04,
    });
    expect(f).toEqual({
      powerW: 251, avg30sW: 250, avg3minW: 240, avg5minW: 239, balancePercent: 64, balanceTrend: -4, hr: 162,
      hrDriftPct: 4, cadenceRpm: 88, speedKmh: 38, elapsedS: 1520, doneKm: 12.3, remainingKm: 7.7, remainingS: 712, gradePct: 3,
    });
  });

  it("lists lost signals and never fills them in", () => {
    const f = buildLiveFacts({
      power: { status: "stale", lastRaw: 300, ageMs: 9000 },
      hr: { status: "aberrant", lastRaw: 260 },
      cadence: { status: "missing" },
      balancePercent: 40,
      avg30s: 280,
      hrDriftPct: 3,
    });
    expect(f).toEqual({ balancePercent: 40, lost: ["power", "hr"] });
  });
});
