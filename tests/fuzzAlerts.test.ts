import { describe, expect, it } from "vitest";
import {
  ALERT_CAP_S,
  ALERT_MIN_GAP_S,
  AlertMonitor,
  CAUTION_CLEAR_S,
  MILESTONES_KM,
  QUIET_AFTER_ANSWER_S,
  type AlertGate,
  type AlertInput,
  type AlertMonitorSnapshot,
  type CoachAlert,
} from "../src/coach/alerts";
import { figuresIn } from "../src/coach/figures";
import { spellNumbers } from "../src/coach/numberWords";
import { toSpokenText } from "../src/coach/spoken";
import { expectGoodFrench } from "./fixtures/goodFrench";
import { forSeeds, type Random } from "./fixtures/random";
import { randomContext } from "./fixtures/randomContext";

type Heard = CoachAlert & { atS: number };

/** A value that holds for a while, then takes another one. */
function held<T>(r: Random, longestS: number, make: () => T): (nowS: number) => T {
  let value = make();
  let untilS = r.int(1, longestS);
  return (nowS) => {
    if (nowS >= untilS) {
      value = make();
      untilS = nowS + r.int(1, longestS);
    }
    return value;
  };
}

/** A whole ride in which everything changes: reserve, sensors, heart rate, distance to go, road. */
function madeUpRide(r: Random): (nowS: number) => AlertInput {
  const { model, rider, course, mode, language } = randomContext(r);
  const speedKmh = r.int(100, 500) / 10;
  let remainingM = r.int(500, 9000);
  let positionM = course?.positionM ?? 0;
  let balance = 100;
  const slope = held(r, 90, () => r.pick([-0.5, -0.2, 0, 0.1, 0.4]));
  const power = held(r, 120, () => r.pick(["ok", "ok", "ok", "lost", "missing"] as const));
  const hr = held(r, 120, () => r.pick(["ok", "ok", "lost", "missing"] as const));
  const watts = held(r, 400, () => Math.round(model.cp * (0.4 + r.next())));
  const pulse = held(r, 100, () => r.int(90, 200));
  const estimated = held(r, 60, () => r.chance(0.2));
  return (nowS) => {
    balance = Math.min(100, Math.max(-40, balance + slope(nowS)));
    remainingM = Math.max(0, remainingM - speedKmh / 3.6);
    positionM += speedKmh / 3.6;
    const lost = (["power", "hr"] as const).filter((signal) => (signal === "power" ? power : hr)(nowS) === "lost");
    return {
      nowS, mode: mode ?? "race", language: language ?? "en", model, balanceJ: (balance / 100) * model.wPrime,
      live: {
        balancePercent: Math.round(balance),
        ...(power(nowS) === "ok" && { powerW: watts(nowS), avg30sW: watts(nowS), avg3minW: watts(nowS), avg5minW: watts(nowS) }),
        ...(hr(nowS) === "ok" && { hr: pulse(nowS) }),
        ...(lost.length > 0 && { lost }),
      },
      ...(rider && { rider }),
      ...(mode !== "ride" && { progress: { remainingM, speedKmh, estimated: estimated(nowS) } }),
      ...(course && { course: { ...course, positionM, estimated: estimated(nowS) } }),
    };
  };
}

const saved = (monitor: AlertMonitor) => JSON.parse(JSON.stringify(monitor.snapshot())) as AlertMonitorSnapshot;

describe("alerts, whatever happens in the ride", () => {
  it("are true to read and to hear, spaced out, and not repeated after a restart", async () => {
    await forSeeds(8, (r) => {
      const at = madeUpRide(r);
      const gate = held<AlertGate>(r, 40, () => ({ busy: r.chance(0.2) }));
      let monitor = new AlertMonitor();
      let lastAnswerS: number | undefined;
      const heard: Heard[] = [];
      for (let nowS = 0; nowS < 1500; nowS++) {
        const input = at(nowS);
        if (r.chance(0.004)) lastAnswerS = nowS;
        if (r.chance(0.003)) {
          const state = saved(monitor);
          monitor = new AlertMonitor();
          monitor.restore(state);
        }
        const { busy } = gate(nowS);
        const alert = monitor.tick(input, { busy, ...(lastAnswerS !== undefined && { lastAnswerS }) });
        if (!alert) continue;
        expect(busy).toBe(false);
        if (lastAnswerS !== undefined) expect(nowS - lastAnswerS).toBeGreaterThanOrEqual(QUIET_AFTER_ANSWER_S);
        expect(alert.text).not.toMatch(/NaN|undefined|Infinity|null|[-−]\d|\b0 (?:W|m|km|s|min)\b/);
        const spoken = toSpokenText(alert.text, input.language);
        const figures = (text: string) => figuresIn(text).filter((f) => f.said !== 1).map((f) => `${f.value} ${f.unit}`);
        expect(figures(spoken), spoken).toEqual(figures(alert.text));
        expect(figures(spellNumbers(spoken, input.language)), spoken).toEqual(figures(alert.text));
        if (input.language === "fr") expectGoodFrench(alert.text);
        const last = heard.at(-1);
        if (last) {
          const gap = nowS - last.atS;
          expect(gap).toBeGreaterThanOrEqual(ALERT_MIN_GAP_S);
          const closes = alert.rule.endsWith("-back") && last.rule === alert.rule.replace("back", "lost");
          if (!closes && !/^to-go-[12]km$/.test(alert.rule) && alert.priority <= last.priority) expect(gap).toBeGreaterThanOrEqual(ALERT_CAP_S);
        }
        heard.push({ ...alert, atS: nowS });
      }
      for (const km of MILESTONES_KM) expect(heard.filter((a) => a.rule === `to-go-${km}km`).length).toBeLessThanOrEqual(1);
    });
  });

  it("leave the rider with the truth about a sensor that comes and goes", async () => {
    await forSeeds(300, (r) => {
      const signal = r.pick(["power", "hr"] as const);
      const monitor = new AlertMonitor();
      const live = signal === "power" ? { powerW: 200 } : { hr: 140 };
      let last: string | undefined;
      let nowS = 0;
      for (let stretch = 0; stretch < 12; stretch++) {
        const lost = stretch % 2 === 1;
        const lengthS = r.pick([r.int(1, 30), r.int(20, 200)]);
        for (let i = 0; i < lengthS; i++, nowS++) {
          const alert = monitor.tick({
            nowS, mode: "ride", language: "en", model: { cp: 250, wPrime: 20_000 }, balanceJ: 20_000,
            live: { balancePercent: 100, ...(lost ? { lost: [signal] } : live) },
          }, { busy: false });
          if (alert) last = alert.rule;
        }
        if (!lost && lengthS > 30) expect(last, `back for ${lengthS} s, at ${nowS} s`).not.toBe(`${signal}-lost`);
        if (lost && lengthS > 130) expect(last, `lost for ${lengthS} s, at ${nowS} s`).toBe(`${signal}-lost`);
      }
    });
  });

  it("say again a heart rate that stays too high, when it had come back to normal", async () => {
    await forSeeds(80, (r) => {
      const monitor = new AlertMonitor();
      const rider = { ...randomContext(r).rider, cpW: 250, wPrimeKJ: 20, hrAtCp: 165, maxHrSeen: 190 } as AlertInput["rider"];
      let nowS = 0;
      for (let stretch = 0; stretch < 8; stretch++) {
        const high = stretch % 2 === 1;
        const lengthS = high ? r.int(10, 500) : r.int(CAUTION_CLEAR_S + 1, 200);
        let said = 0;
        for (let i = 0; i < lengthS; i++, nowS++) {
          const alert = monitor.tick({
            nowS, mode: "ride", language: "fr", model: { cp: 250, wPrime: 20_000 }, balanceJ: 20_000, rider,
            live: { balancePercent: 100, powerW: 150, avg30sW: 150, avg5minW: 150, hr: high ? 175 : 130 },
          }, { busy: false });
          if (alert?.rule.startsWith("caution-")) said++;
        }
        if (!high) expect(said).toBe(0);
        else if (lengthS > 300) expect(said, `high for ${lengthS} s, until ${nowS} s`).toBe(1);
        else expect(said).toBeLessThanOrEqual(1);
      }
    });
  });

  it("survive a damaged race file", async () => {
    await forSeeds(150, (r) => {
      const at = madeUpRide(r);
      const before = new AlertMonitor();
      for (let nowS = 0; nowS < 60; nowS += 5) before.tick(at(nowS), { busy: false });
      const monitor = new AlertMonitor();
      expect(() => monitor.restore(r.damageValue(saved(before)) as AlertMonitorSnapshot)).not.toThrow();
      for (let nowS = 60; nowS < 70; nowS++) monitor.tick(at(nowS), { busy: false });
    });
  });
});
