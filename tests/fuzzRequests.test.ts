import { describe, expect, it } from "vitest";
import { parseSaucePayload } from "../app/main/rivalsClient";
import { prepareAnswer, type AnswerContext } from "../src/coach/answer";
import { buildPrompt } from "../src/coach/prompt";
import { validateCoachRequest, type CoachRequest } from "../src/coach/request";
import type { Reading } from "../src/sensors/liveReadings";
import { forSeeds, type Random } from "./fixtures/random";

const QUESTIONS = [
  "can I attack?", "attack at 350 W", "+80 W for 2 min?", "how am I doing?", "should I bridge?", "how strong is the rider ahead?",
  "how are the others?", "how long can I hold this?", "how hard can I keep going?", "how hard can I go for 20 min?", "am I in zone 2?",
  "3 km to go, can I attack?", "can I do 200 W less?", "should I eat now?",
];

/** What Sauce for Zwift answers: everybody up to 15 minutes ahead (gap < 0) or behind. */
const sauceRiders = (random: Random, count: number) =>
  Array.from({ length: count }, () => ({
    athleteId: random.int(1, 1e7),
    gap: (random.next() - 0.5) * random.pick([2, 20, 200, 1800]),
    state: { power: random.int(0, random.pick([300, 600, 2400])), heartrate: random.int(0, 220), speed: random.next() * 80 },
    athlete: { weight: random.pick([0, 45, 75, 110]), ftp: random.pick([0, 60, 200, 450]), category: random.pick(["A", "B", "E"]), racingScore: random.int(0, 1000) },
    stats: { power: { peaks: { 300: { avg: random.int(0, 600) } } } },
  }));

function reading(random: Random, min: number, max: number): Reading {
  const value = min + random.next() * (max - min);
  switch (random.pick(["ok", "ok", "ok", "missing", "stale", "aberrant"] as const)) {
    case "ok":
      return { status: "ok", value, lastRaw: value, ageMs: 100 };
    case "missing":
      return { status: "missing" };
    case "stale":
      return { status: "stale", lastRaw: value, ageMs: random.int(3000, 700_000), ...(random.chance(0.5) && { fileActive: true }) };
    default:
      return { status: "aberrant", lastRaw: value * 5, ageMs: 100 };
  }
}

function context(random: Random): AnswerContext {
  const some = <T>(make: () => T): T | undefined => (random.chance(0.75) ? make() : undefined);
  const model = { cp: random.int(60, 420) + random.next(), wPrime: random.pick([2000, 6000, 15_000, 60_000]) + random.next() };
  return {
    model,
    balanceJ: random.chance(0.7) ? model.wPrime * random.next() : -random.next() * random.pick([1000, 10_000, 60_000]),
    power: reading(random, 0, 1200),
    hr: some(() => reading(random, 30, 230)),
    cadence: some(() => reading(random, 0, 200)),
    avg30s: some(() => random.next() * 900),
    avg3min: some(() => random.next() * 600),
    avg5min: some(() => random.next() * 500),
    balanceTrend: some(() => (random.next() - 0.8) * 300),
    weightKg: some(() => 40 + random.next() * 100),
    mode: random.pick(["race", "ride"] as const),
    speedKmh: some(() => random.next() * random.pick([0, 0.01, 40, 90])),
    elapsedS: some(() => random.next() * 200_000),
    doneM: some(() => random.next() * 2e5),
    gradePct: some(() => (random.next() - 0.5) * 60),
    progress: some(() => ({ remainingM: random.next() * random.pick([1, 500, 50_000]), speedKmh: random.next() * random.pick([0.1, 40, 80]) })),
    rivals: some(() => ({
      updatedAtMs: 1e12 - random.int(0, 16_000),
      source: "sauce" as const,
      nearby: parseSaucePayload(sauceRiders(random, random.pick([0, 1, 10, 250]))).nearby,
    })),
    nowMs: 1e12,
    language: random.pick(["en", "fr"] as const),
  };
}

const received = (request: CoachRequest) => validateCoachRequest(JSON.parse(JSON.stringify(request)));

function requestFor(question: string, ctx: AnswerContext): CoachRequest {
  const answer = prepareAnswer(question, ctx);
  if (answer.kind !== "ready") throw new Error(answer.text);
  return answer.request;
}

describe("requests to the coach", () => {
  // A refused request costs the rider the phrased answer. Only a question that states a nonsense power or duration
  // itself ("9999 W", "for 40 hours") may be refused: none is asked here.
  it("are never refused by the checks of the server, whatever the ride", async () => {
    await forSeeds(500, (random) => {
      const answer = prepareAnswer(random.pick(QUESTIONS), context(random));
      if (answer.kind !== "ready") return;
      const sent = JSON.parse(JSON.stringify(answer.request)) as unknown;
      const valid = received(answer.request);
      expect(valid).toEqual(sent);
      expect(buildPrompt(valid).user).not.toMatch(/undefined|NaN|Infinity|\[object/);
    });
  });
});

describe("requests that were refused", () => {
  const ride: AnswerContext = {
    model: { cp: 250, wPrime: 15_000 },
    balanceJ: 9000,
    power: { status: "ok", value: 240 },
    avg30s: 240,
    speedKmh: 40,
    progress: { remainingM: 20_000, speedKmh: 40 },
    nowMs: 1e12,
  };
  const among = (...riders: object[]): AnswerContext => ({
    ...ride,
    rivals: { updatedAtMs: 1e12, source: "sauce", nearby: parseSaucePayload(riders).nearby },
  });

  it("a rider or a group more than ten minutes away", () => {
    const far = among({ athleteId: 1, gap: -840, state: { power: 300, speed: 42 } });
    for (const question of ["how strong is the rider ahead?", "how are the others?", "should I bridge?"]) {
      expect(() => received(requestFor(question, far)), question).not.toThrow();
    }
  });

  it("a big event, with hundreds of riders around", () => {
    const crowd = among(...Array.from({ length: 450 }, (_, i) => ({ athleteId: i, gap: i / 10, state: { power: 220 } })));
    const request = received(requestFor("how are the others?", crowd));
    expect(request.kind === "peloton" && request.facts.nearbyCount).toBe(450);
  });

  it("a rider sprinting far above a public FTP that is too low", () => {
    const sprint = among({ athleteId: 1, gap: -2, state: { power: 900 }, athlete: { ftp: 100, weight: 70 } });
    const request = received(requestFor("how are the others?", sprint));
    expect(request.facts).not.toHaveProperty("strongestEffortPct");
  });

  it("a reserve far below zero, with a profile read from easy rides only", () => {
    const emptied = { ...among({ athleteId: 1, gap: -20, state: { power: 300, speed: 42 } }), balanceJ: -200_000 };
    for (const question of ["how am I doing?", "can I attack?", "+50 W for 2 min?", "should I bridge?", "how are the others?"]) {
      expect(received(requestFor(question, emptied)).facts, question).toMatchObject({ balancePercent: -1000 });
    }
  });

  it("the pace to keep, asked on the finish line", () => {
    const line = { ...ride, progress: { remainingM: 3, speedKmh: 40 } };
    const rider = { cpW: 250, wPrimeKJ: 15, best5sW: 900, best1minW: 450, profileRides: 1, weekRides: 0, weekHours: 0, weekKm: 0, monthHours: 0, monthKm: 0 };
    expect(received(requestFor("how hard can I keep going?", { ...line, rider })).facts).toMatchObject({ durationS: 1 });
    // Without the rider's short efforts, the answer is about two minutes.
    expect(received(requestFor("how hard can I keep going?", line)).facts).toMatchObject({ durationS: 120 });
  });
});
