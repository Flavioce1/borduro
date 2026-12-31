import { describe, expect, it } from "vitest";
import { assessAttack } from "../src/engine/assessAttack";
import { bestAverage, toPerSecondPower } from "../src/engine/powerCurve";
import { believableSeconds, effortCap, maxPowerFor, shortLimitKnown } from "../src/engine/shortEfforts";
import { RaceSession, type SessionSnapshot } from "../src/live/session";
import { followUp, isRaceTrace, TRACE_MAX_STEPS, traceRows, type RaceTrace } from "../src/live/trace";
import { RideClock } from "../src/race/rideClock";
import { NEGATIVE_POWER_TOLERANCE_W } from "../src/sensors/liveReadings";
import { forSeeds, type Random } from "./fixtures/random";

interface Reading {
  kind: "power" | "hr";
  value: number;
  t: number;
}

/** What sensors send in a race: about one value a second, dropouts, values out of range, clocks that go back. */
function readings(random: Random, seconds: number, fromT: number): Reading[] {
  const out: Reading[] = [];
  let t = fromT;
  let power = 220;
  for (const end = fromT + seconds; t < end;) {
    t += random.chance(0.01) ? random.pick([2.9, 3, 3.1, 30, 400]) : 0.8 + 0.4 * random.next();
    if (random.chance(0.03)) power = random.int(0, 900);
    const at = random.chance(0.01) ? t - random.int(0, 20) : t;
    out.push({ kind: "power", value: random.chance(0.01) ? random.oddNumber() : power, t: at });
    if (random.chance(0.8)) out.push({ kind: "hr", value: random.chance(0.01) ? random.oddNumber() : random.int(100, 180), t: at + random.next() });
  }
  return out;
}

const feed = (session: RaceSession, list: readonly Reading[]) => {
  for (const r of list) {
    if (r.kind === "power") session.addPower(r.value, r.t);
    else session.addHr(r.value, r.t);
  }
};

/** The same figures worked out the long way, from the list of what counts. */
function byHand(list: readonly Reading[], model: { cp: number; wPrime: number }) {
  const kept: { t: number; dt: number; power: number }[] = [];
  let first: number | undefined;
  let last: number | undefined;
  let gapS = 0;
  let balance = model.wPrime;
  let lowest = balance;
  for (const { kind, value: sent, t } of list) {
    if (kind !== "power" || !(sent >= NEGATIVE_POWER_TOLERANCE_W && sent <= 2500) || (last !== undefined && t <= last)) continue;
    // Slightly negative: the rider is not pedalling.
    const value = sent < 0 ? 0 : sent;
    const dt = last === undefined ? 0 : t - last;
    first ??= t;
    last = t;
    if (dt > 3) gapS += dt;
    else if (dt > 0) {
      kept.push({ t, dt, power: value });
      const under = model.cp - value;
      balance = under < 0 ? balance + under * dt : model.wPrime - (model.wPrime - balance) * Math.exp((-under * dt) / model.wPrime);
      lowest = Math.min(lowest, balance);
    }
  }
  const spent = (from: number, to: number) => {
    let joules = 0;
    let covered = 0;
    for (const k of kept) {
      const dt = Math.min(k.t, to) - Math.max(k.t - k.dt, from);
      if (dt > 0) [joules, covered] = [joules + dt * k.power, covered + dt];
    }
    return { joules, covered };
  };
  return { kept, gapS, balance, lowest, durationS: (last ?? 0) - (first ?? 0), first, last, spent };
}

describe("the live state of a race", () => {
  it("adds up to what the sensors sent", async () => {
    await forSeeds(60, (random) => {
      const model = { cp: random.int(120, 380), wPrime: random.int(5_000, 40_000) };
      const session = new RaceSession(model);
      const list = readings(random, random.pick([20, 400, 1500, 5000]), random.next() * 1e6);
      feed(session, list);
      const hand = byHand(list, model);
      const all = hand.spent(-Infinity, Infinity);
      const summary = session.summary();
      expect(session.balanceJ).toBeCloseTo(hand.balance, 3);
      expect(session.balanceJ).toBeLessThanOrEqual(model.wPrime);
      expect(summary.minBalancePercent).toBeCloseTo((100 * hand.lowest) / model.wPrime, 6);
      expect(summary.durationS).toBeCloseTo(hand.durationS, 6);
      expect(summary.gapS).toBeCloseTo(hand.gapS, 4);
      if (all.covered) expect(summary.avgPower).toBeCloseTo(all.joules / all.covered, 4);
      else expect(summary.avgPower).toBeUndefined();
      for (const windowS of [30, 180, 300]) {
        const { joules, covered } = hand.spent((hand.last ?? 0) - windowS, hand.last ?? 0);
        // At the edge of 80 %, rounding decides.
        if (Math.abs(covered - 0.8 * windowS) < 1e-6) continue;
        const average = session.average(windowS);
        if (covered < 0.8 * windowS) expect(average).toBeUndefined();
        else expect(average).toBeCloseTo(joules / covered, 4);
      }
      for (const n of [session.averageHr(300) ?? 100, session.hrDriftPercent() ?? 0, session.balanceTrendPercent() ?? 0]) expect(Number.isFinite(n)).toBe(true);
      const heart = session.averageHr(60);
      if (heart !== undefined) expect(heart >= 30 && heart <= 230).toBe(true);
    });
  });

  it("draws the same curves as the readings put in steps at once", async () => {
    await forSeeds(40, (random) => {
      const model = { cp: 250, wPrime: 20_000 };
      const session = new RaceSession(model);
      // Up to 5 h: the steps are merged several times.
      const list = readings(random, random.pick([60, 3000, 8000, 18_000]), 1000);
      feed(session, list);
      const hand = byHand(list, model);
      const trace = session.trace.snapshot(0, model.cp);
      if (!hand.kept.length) return expect(trace).toBeUndefined();
      const { stepS, power } = trace as RaceTrace;
      expect(isRaceTrace(trace)).toBe(true);
      expect(power.length).toBeLessThanOrEqual(TRACE_MAX_STEPS);
      const steps = power.map(() => ({ joules: 0, s: 0 }));
      for (const k of hand.kept) {
        const step = steps[Math.floor((k.t - (hand.first as number)) / stepS)] as { joules: number; s: number };
        step.joules += k.power * k.dt;
        step.s += k.dt;
      }
      steps.forEach(({ joules, s }, i) => {
        if (s === 0) expect(power[i]).toBeNull();
        else expect(Math.abs((power[i] as number) - joules / s)).toBeLessThan(0.51);
      });
      const rows = traceRows(trace as RaceTrace);
      expect(rows.length).toBeLessThanOrEqual(12);
      rows.forEach((row, i) => expect(row.toS > row.fromS && (i === 0 || row.fromS === rows[i - 1]?.toS)).toBe(true));
      const after = followUp(trace as RaceTrace, random.int(-100, 20_000));
      if (after) expect(Object.values(after).every(Number.isFinite)).toBe(true);
    });
  });

  it("goes on after a restart as if nothing had happened", async () => {
    await forSeeds(60, (random) => {
      const model = { cp: 250, wPrime: 20_000 };
      const whole = new RaceSession(model);
      const list = readings(random, 1500, 1000);
      const cut = random.int(1, list.length - 1);
      feed(whole, list.slice(0, cut));
      const saved = JSON.parse(JSON.stringify(whole.snapshot())) as SessionSnapshot;
      if (saved.lastT === undefined) return;
      const resumed = new RaceSession(model);
      // Another start of the app: its clock says something else.
      const shift = random.int(-900, 5000);
      resumed.restore(saved, saved.lastT + shift);
      const trace = whole.trace.snapshot(0, model.cp);
      if (trace) resumed.trace.restore(JSON.parse(JSON.stringify(trace)) as RaceTrace);
      const rest = list.slice(cut);
      feed(whole, rest);
      feed(resumed, rest.map((r) => ({ ...r, t: r.t + shift })));
      expect(resumed.balanceJ).toBeCloseTo(whole.balanceJ, 3);
      const [a, b] = [resumed.summary(), whole.summary()];
      expect(a.durationS).toBeCloseTo(b.durationS, 3);
      expect(a.gapS).toBeCloseTo(b.gapS, 3);
      expect(a.minBalancePercent).toBeCloseTo(b.minBalancePercent, 6);
      if (b.avgPower !== undefined) expect(a.avgPower).toBeCloseTo(b.avgPower, 3);
      expect(resumed.trace.snapshot(0, 250)?.power.length).toBe(whole.trace.snapshot(0, 250)?.power.length);
    });
  });
});

describe("what the rider can still do", () => {
  it("says yes to a power exactly when it is at most the one it gives to the finish", async () => {
    await forSeeds(3000, (random) => {
      const model = { cp: random.int(120, 380), wPrime: random.int(5_000, 40_000) };
      const best1minW = random.int(200, 900);
      const bests = random.pick([undefined, {}, { best1minW }, { best5sW: best1minW + random.int(1, 900) }, { best1minW, best5sW: best1minW + random.int(1, 900) }]);
      const balanceJ = random.next() * model.wPrime * 1.2 - 0.2 * model.wPrime;
      const remainingS = random.chance(0.5) ? random.next() * 90 + 0.01 : random.next() * 7200;
      const most = maxPowerFor(model, balanceJ, remainingS, bests);
      // Past an hour, nobody holds critical power.
      if (remainingS <= 3600) expect(most).toBeGreaterThanOrEqual(model.cp);
      expect(most).toBeLessThanOrEqual(3000);
      const ask = (targetPower: number) => assessAttack({ model, balanceJ, targetPower, remainingS, bests });
      expect(ask(most - 0.01).holdsToFinish).toBe(true);
      // Critical power itself is always held, even past what a short best says. Without a short best, the last two
      // minutes have a maximum held back on purpose: the reserve alone says yes or no.
      if (most !== model.cp && shortLimitKnown(remainingS, bests)) expect(ask(most + 0.01).holdsToFinish).toBe(false);
      // Longer never allows more.
      expect(maxPowerFor(model, balanceJ, remainingS * 1.5, bests)).toBeLessThanOrEqual(most + 1e-9);
      expect(effortCap(remainingS * 1.5, bests)).toBeLessThanOrEqual(effortCap(remainingS, bests) + 1e-9);
      expect(believableSeconds(most, bests)).toBeGreaterThanOrEqual(0);
    });
  });
});

describe("the best efforts of a ride", () => {
  it("are the best of every window, pauses counted as 0 W, whatever the order of the samples", async () => {
    await forSeeds(150, (random) => {
      const samples: { t: number; power: number }[] = [];
      let t = 0;
      for (let i = random.int(0, 120); i > 0; i--) {
        samples.push({ t, power: random.int(0, 1200) });
        t += random.chance(0.05) ? random.int(2, 60) : 1;
      }
      const watts = Array<number>(samples.length ? (samples.at(-1)?.t ?? 0) + 1 : 0).fill(0);
      for (const s of samples) watts[s.t] = s.power;
      for (let i = random.int(0, 5); i > 0 && samples.length; i--) samples.push(samples.splice(random.int(0, samples.length - 1), 1)[0]!);
      const perSecond = toPerSecondPower(samples);
      expect(perSecond).toEqual(watts);
      const windowS = random.int(1, 150);
      let best: number | undefined;
      for (let from = 0; from + windowS <= watts.length; from++) {
        const average = watts.slice(from, from + windowS).reduce((a, b) => a + b, 0) / windowS;
        best = Math.max(best ?? 0, average);
      }
      if (best === undefined) expect(bestAverage(perSecond, windowS)).toBeUndefined();
      else expect(bestAverage(perSecond, windowS)).toBeCloseTo(best, 6);
    });
  });
});

describe("the clock of the race", () => {
  it("never goes back, and counts the time awake and asleep once, whatever is done to the computer's clock", async () => {
    await forSeeds(200, (random) => {
      let awakeS = random.next() * 1000;
      let wallS = 1_790_000_000;
      const clock = new RideClock(() => awakeS, () => wallS * 1000);
      const start = clock.now();
      let expected = 0;
      let last = start;
      for (let i = 0; i < 100; i++) {
        const passed = random.next() * 2;
        awakeS += passed;
        wallS += passed;
        expected += passed;
        if (random.chance(0.05)) {
          // performance.now() stands still in sleep on macOS and Linux, the wall clock does not.
          const asleep = random.int(6, 5000);
          wallS += asleep;
          expected += asleep;
        } else if (random.chance(0.2)) {
          // Set back by hand or by the network, or put right by a second or two: no time has passed.
          wallS += random.pick([-3600, -30, -1.5, 1.5, 4]);
        }
        const now = clock.now();
        expect(now).toBeGreaterThanOrEqual(last);
        expect(now - start).toBeCloseTo(expected, 3);
        last = now;
      }
    });
  });
});
