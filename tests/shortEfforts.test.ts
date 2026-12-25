import { describe, expect, it } from "vitest";
import { prepareAnswer, type AnswerContext } from "../src/coach/answer";
import { decide } from "../src/coach/decide";
import { validateCoachRequest } from "../src/coach/request";
import type { RiderFacts } from "../src/coach/rider";
import { believableSeconds, effortCap, maxPowerFor } from "../src/engine/shortEfforts";

const model = { cp: 253, wPrime: 15_200 };
const bests = { best5sW: 800, best1minW: 450 };

describe("short efforts", () => {
  it("caps the model with the rider's best efforts under a few minutes", () => {
    // CP + W′/10 s would be 1773 W for a rider whose best 5 s is 800 W.
    expect(maxPowerFor(model, model.wPrime, 10, bests)).toBeLessThan(840);
    expect(maxPowerFor(model, model.wPrime, 60, bests)).toBeCloseTo(472.5);
    // From five minutes on, the model alone decides.
    expect(maxPowerFor(model, model.wPrime, 300, bests)).toBeCloseTo(253 + 15_200 / 300);
    expect(maxPowerFor(model, -500, 300, bests)).toBe(253);
  });

  it("falls steadily from the best 5 seconds to the best minute, and the time a power lasts follows it", () => {
    expect(effortCap(2, bests)).toBeCloseTo(840);
    for (const s of [5, 12, 30, 59]) expect(believableSeconds(effortCap(s, bests), bests)).toBeCloseTo(s, 5);
    expect(believableSeconds(1500, bests)).toBe(0);
    expect(believableSeconds(400, bests)).toBe(Number.POSITIVE_INFINITY);
  });

  it("promises no more than the two-minute power when no ride gives a short best", () => {
    // CP + W′/t alone would say 15,453 W for a second.
    for (const s of [1, 10, 60, 120]) expect(maxPowerFor(model, model.wPrime, s, {})).toBeCloseTo(253 + 15_200 / 120);
    // Less when the reserve does not allow it, and nothing changes from two minutes on.
    expect(maxPowerFor(model, 1500, 30, undefined)).toBeCloseTo(303);
    expect(maxPowerFor(model, model.wPrime, 300, undefined)).toBe(maxPowerFor(model, model.wPrime, 300, bests));
    expect(maxPowerFor(model, model.wPrime, 1, { best5sW: 800 })).toBeCloseTo(840);
  });
});

describe("answers near the line and on sprints", () => {
  const rider: RiderFacts = { cpW: 253, wPrimeKJ: 15.2, profileRides: 9, weekRides: 2, weekHours: 2, weekKm: 60, monthHours: 8, monthKm: 240, ...bests };
  const ctx: AnswerContext = { model, power: { status: "ok", value: 240 }, avg30s: 240, balanceJ: model.wPrime, progress: { remainingM: 15_000, speedKmh: 38 }, rider };
  const ask = (question: string, over: Partial<AnswerContext> = {}) => {
    const answer = prepareAnswer(question, { ...ctx, ...over });
    if (answer.kind !== "ready") throw new Error(answer.text);
    // The main process and the server refuse a request out of bounds: every answer must pass.
    validateCoachRequest(answer.request);
    return answer.quickText;
  };

  it("does not say yes to a sprint above anything the rider has done", () => {
    expect(ask("can I do 1500 W for 10 s?")).toBe("No: 1500 W for 10 s is too much (264 W max to the finish).");
    expect(ask("can I do 600 W for 10 s?")).toBe("Yes: you can hold 600 W for 10 s.");
    expect(ask("je peux faire 1500 W pendant 10 s ?", { language: "fr", progress: undefined })).toBe("Non : trop juste pour 1500 W sur 10 s (737 W max).");
  });

  it("does not call the reserve empty when the power asked about is above the best sprint", () => {
    const question = "how long can I hold 1000 W?";
    expect(ask(question)).toBe("No: 1000 W is more than you can hold.");
    expect(ask(question, { language: "fr" })).toBe("Non : 1000 W, c'est plus que ce que tu peux tenir.");
    expect(ask("can I attack at 1000 W?", { mode: "ride", progress: undefined })).toBe("No: 1000 W is more than you can hold.");
    expect(ask(question, { balanceJ: 0 })).toBe("No: your reserve is empty, ease off.");
  });

  it("gives a believable maximum in the last metres", () => {
    for (const remainingM of [100, 50, 20, 5]) {
      const max = Number(ask("how am I doing?", { progress: { remainingM, speedKmh: 45 } }).match(/(\d+) W max/)?.[1]);
      expect(max).toBeLessThanOrEqual(840);
    }
  });

  it("does not guess the sprint of a rider whose powers were typed", () => {
    const { best5sW: _5, best1minW: _1, ...ridden } = rider;
    const typed: RiderFacts = ridden;
    const at = (remainingM: number) => ({ rider: typed, progress: { remainingM, speedKmh: 45 } });
    expect(ask("how am I doing?", at(100))).toBe("Reserve 100%.");
    expect(ask("how am I doing?", at(3000))).toMatch(/^Reserve 100%\. \d+ W max to the finish\.$/);
    expect(ask("what gear should I use?", at(100))).not.toContain("to the finish");
    // The answer is then about two minutes, and says so.
    expect(ask("how hard can I go for 10 s?", at(8000))).toBe("Yes: up to 380 W for 2 min, you're at 240 W.");
    // An attack the reserve allows is still a yes, and the maximum sent with it neither denies it nor promises the moon.
    const answer = prepareAnswer("can I attack at 500 W?", { ...ctx, ...at(100) });
    expect(answer).toMatchObject({ kind: "ready", quickText: "Yes: you can hold 500 W to the finish.", request: { facts: { verdict: "go", maxPowerToFinish: 500 } } });
    // The same on a road known to the finish, 20 kJ away.
    const situation = { powerNow: 240, speedKmh: 45, distanceRemainingM: 500, balanceJ: model.wPrime };
    expect(decide(model, situation, 500, (watts) => 20_000 / watts, typed)).toMatchObject({ verdict: "go", maxPowerToFinish: 500, remainingS: 40 });
  });

  it("answers the question about the finish, not about a climb or an effort", () => {
    expect(ask("can I do 320 W?")).toMatch(/^Partly: 320 W/);
    expect(ask("can I do 320 W for 1 km?")).toMatch(/^Partly: 320 W/);
    expect(ask("the climb is 3 km long, can I do 320 W?")).toMatch(/^Partly: 320 W/);
    expect(ask("can I go plus 80 watts?")).toBe(ask("can I do +80 W?"));
  });

  it("assesses the rider ahead even when a short name hides in the question", () => {
    const near = (id: string, firstName: string, name: string, gapS: number, powerW: number) => ({ id, firstName, name, gapS, powerW });
    const nearby = [near("1", "Marc", "Marc Dubois", 4, 330), near("2", "Al", "Al Smith", -12, 150), near("3", "Ian", "Ian Hale", -20, 120)];
    const rivals = { updatedAtMs: Date.now(), nearby } as unknown as AnswerContext["rivals"];
    expect(ask("how is the rival ahead?", { rivals })).toContain("+4 s · 330 W");
    expect(ask("how strong is Al?", { rivals })).toContain("-12 s · 150 W");
  });
});
