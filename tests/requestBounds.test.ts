import { describe, expect, it } from "vitest";
import { prepareAnswer, type AnswerContext } from "../src/coach/answer";
import { buildLiveFacts } from "../src/coach/live";
import { validateCoachRequest, type CoachRequest } from "../src/coach/request";
import type { RiderFacts } from "../src/coach/rider";
import { recordsToSamples } from "../src/history/fit";
import { summaryFromStreams } from "../src/strava/activities";

const model = { cp: 250, wPrime: 20_000 };
const ok = (value: number) => ({ status: "ok" as const, value });

const baseRider: RiderFacts = {
  cpW: 250,
  wPrimeKJ: 20,
  weightKg: 70,
  best5sW: 900,
  best1minW: 450,
  best5minW: 320,
  best20minW: 265,
  profileRides: 40,
  weekRides: 4,
  weekHours: 6,
  weekKm: 180,
  monthHours: 22,
  monthKm: 650,
};

const base: AnswerContext = {
  model,
  power: ok(240),
  hr: ok(150),
  cadence: ok(90),
  balanceJ: 15_000,
  avg30s: 240,
  avg3min: 235,
  avg5min: 230,
  rider: baseRider,
  speedKmh: 36,
  elapsedS: 1800,
  doneM: 18_000,
  progress: { remainingM: 9000, speedKmh: 36 },
};

const roundTrip = (r: CoachRequest) => validateCoachRequest(JSON.parse(JSON.stringify(r)));

describe("FIT and Strava power bounds", () => {
  it("drops implausible power: over the sensors' limit in a FIT file, from 3000 W on Strava", () => {
    const samples = recordsToSamples([
      { timestamp: "2026-11-16T10:00:00Z", power: 250 },
      { timestamp: "2026-11-16T10:00:01Z", power: 3000 },
      { timestamp: "2026-11-16T10:00:02Z", power: 65535 },
      { timestamp: "2026-11-16T10:00:03Z", power: -5 },
      { timestamp: "2026-11-16T10:00:04Z", power: Number.NaN },
      { timestamp: "2026-11-16T10:00:05Z", power: Number.POSITIVE_INFINITY },
      { timestamp: "2026-11-16T10:00:06Z", power: 2501 },
      { timestamp: "2026-11-16T10:00:07Z", power: 2500 },
      { timestamp: "2026-11-16T10:00:08Z", power: -51 },
      { timestamp: "2026-11-16T10:00:09Z", power: 0 },
    ]);
    // -5 W counts as 0 W.
    expect(samples.map((s) => [s.t, s.power])).toEqual([[0, 250], [3, 0], [7, 2500], [9, 0]]);

    const time = Array.from({ length: 5 }, (_, i) => i);
    const watts = time.map((i) => (i === 2 ? 3000 : 250));
    const strava = summaryFromStreams({ time: { data: time }, watts: { data: watts } });
    // Strava treats 3000 W as 0 W, so the 5 s best averages 4 * 250 / 5 = 200 W.
    expect(strava.curve.find((p) => p.windowS === 5)?.watts).toBe(200);
  });
});

describe("request bounds at the builders", () => {
  it("omits out-of-bounds optional rider facts and clamps required ones", () => {
    const r = prepareAnswer("how am I doing?", {
      ...base,
      weightKg: 300,
      rider: {
        ...baseRider,
        wPrimeKJ: 150,
        cpW: 1200,
        best5sW: 4500,
        best1minW: 3200,
        hrAtCp: 260,
        maxHrSeen: 50,
      },
    });
    if (r.kind !== "ready") throw new Error();
    expect(r.request.rider?.wPrimeKJ).toBe(100);
    expect(r.request.rider?.cpW).toBe(1000);
    expect(r.request.rider?.best5sW).toBeUndefined();
    expect(r.request.rider?.best1minW).toBeUndefined();
    expect(r.request.rider?.weightKg).toBeUndefined();
    expect(r.request.rider?.hrAtCp).toBeUndefined();
    expect(r.request.rider?.maxHrSeen).toBeUndefined();
    expect(() => roundTrip(r.request)).not.toThrow();
  });

  it("drops rider context when a required rider number is non-finite", () => {
    const r = prepareAnswer("how am I doing?", {
      ...base,
      rider: { ...baseRider, wPrimeKJ: Number.NaN },
    });
    if (r.kind !== "ready") throw new Error();
    expect(r.request.rider).toBeUndefined();
    expect(() => roundTrip(r.request)).not.toThrow();
  });

  it("omits out-of-bounds optional live facts and clamps balancePercent", () => {
    const live = buildLiveFacts({
      power: ok(240),
      hr: ok(300),
      cadence: ok(400),
      balancePercent: 140,
      avg30s: 3500,
      speedKmh: 200,
      elapsedS: 100_000,
      remainingM: 5000,
      remainingS: 180_000,
      finishBasis: "speed",
      gradePct: 55,
    });
    expect(live.balancePercent).toBe(100);
    expect(live.hr).toBeUndefined();
    expect(live.cadenceRpm).toBeUndefined();
    expect(live.avg30sW).toBeUndefined();
    expect(live.speedKmh).toBeUndefined();
    expect(live.elapsedS).toBeUndefined();
    expect(live.remainingS).toBeUndefined();
    expect(live.finishBasis).toBeUndefined();
    expect(live.gradePct).toBeUndefined();
  });

  it("handles remainingS above one day when almost stopped with distance left", () => {
    const crawling: AnswerContext = {
      ...base,
      speedKmh: 0.1,
      progress: { remainingM: 5000, speedKmh: 0.1 },
    };
    const status = prepareAnswer("how am I doing?", crawling);
    if (status.kind !== "ready" || status.request.kind !== "status") throw new Error();
    expect(status.request.live?.remainingS).toBeUndefined();
    expect(status.request.live?.finishBasis).toBeUndefined();
    expect(status.request.facts.remainingS).toBeUndefined();
    expect(status.request.facts.maxPowerToFinish).toBeUndefined();
    expect(() => roundTrip(status.request)).not.toThrow();

    const attack = prepareAnswer("can I attack?", crawling);
    if (attack.kind !== "ready" || attack.request.kind !== "attack") throw new Error();
    expect(attack.request.live?.remainingS).toBeUndefined();
    expect(attack.request.facts.remainingS).toBe(86_400);
    expect(() => roundTrip(attack.request)).not.toThrow();

    const horizon = prepareAnswer("how hard can I keep going?", crawling);
    if (horizon.kind !== "ready" || horizon.request.kind !== "hold") throw new Error();
    expect(horizon.request.live?.remainingS).toBeUndefined();
    expect(horizon.request.facts.durationS).toBe(1200);
    expect(() => roundTrip(horizon.request)).not.toThrow();

    const free = prepareAnswer("should I drink?", crawling);
    if (free.kind !== "ready" || free.request.kind !== "free") throw new Error();
    expect(free.request.live?.remainingS).toBeUndefined();
    expect(free.request.facts.maxPowerToFinishW).toBeUndefined();
    expect(() => roundTrip(free.request)).not.toThrow();
  });

  it("gives the time of a long effort just above CP, not the days its reserve would last", () => {
    // 20 000 J / 0.1 W = 200 000 s > 86 400 s.
    const barelyOver: AnswerContext = {
      ...base,
      balanceJ: 20_000,
      power: ok(250.1),
      avg30s: 250.1,
    };
    const hold = prepareAnswer("how long can I hold this?", barelyOver);
    if (hold.kind !== "ready" || hold.request.kind !== "hold") throw new Error();
    expect(hold.request.facts.holdS).toBe(4285);
    expect(hold.quickText).toBe("About 1 h 10 min at 250 W.");
    expect(() => roundTrip(hold.request)).not.toThrow();

    const horizon = prepareAnswer("how hard can I keep going?", barelyOver);
    if (horizon.kind !== "ready" || horizon.request.kind !== "hold") throw new Error();
    expect(horizon.request.facts.holdS).toBe(4285);
    expect(() => roundTrip(horizon.request)).not.toThrow();

    const free = prepareAnswer("should I drink?", barelyOver);
    if (free.kind !== "ready" || free.request.kind !== "free") throw new Error();
    expect(free.request.facts.holdCurrentS).toBe(4285);
    expect(() => roundTrip(free.request)).not.toThrow();
  });

  it("keeps validateCoachRequest strict on out-of-bounds values", () => {
    const r = prepareAnswer("how am I doing?", base);
    if (r.kind !== "ready") throw new Error();
    const raw = JSON.parse(JSON.stringify(r.request));
    expect(() => validateCoachRequest({ ...raw, rider: { ...raw.rider, best5sW: 4500 } })).toThrow();
    expect(() => validateCoachRequest({ ...raw, rider: { ...raw.rider, wPrimeKJ: 150 } })).toThrow();
    expect(() => validateCoachRequest({ ...raw, live: { ...raw.live, remainingS: 100_000 } })).toThrow();
    expect(() =>
      validateCoachRequest({ kind: "hold", facts: { verdict: "go", powerW: 250, current: true, holdS: 100_000 } }),
    ).toThrow();
  });
});
