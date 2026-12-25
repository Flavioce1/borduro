import { describe, expect, it } from "vitest";
import { aheadText, prepareAnswer, type AnswerContext } from "../src/coach/answer";
import { buildAheadFacts, MAX_FEATURES, nextClimb, topClock, type CourseContext } from "../src/coach/ahead";
import { buildContext, buildMessage } from "../src/coach/prompt";
import { parseQuestion } from "../src/coach/questions";
import { validateCoachRequest, type CoachRequest } from "../src/coach/request";
import { buildCourse, type AltitudeTrack, type CourseProfile, type RouteKey } from "../src/race/course";
import { courseSeconds } from "../src/race/timeToFinish";
import { DEFAULT_RIDE_PARAMS } from "../src/game/virtualSpeed";
import { finishAltitude, FINISH_ROUTE_M, LEADIN_M, LOOP_M, loopRideAltitude } from "./fixtures/syntheticCourse";

function track(altitude: (m: number) => number, toM: number): AltitudeTrack {
  const altM: number[] = [];
  for (let d = 0; d <= toM; d += 20) altM.push(altitude(d));
  return { fromM: 0, stepM: 20, altM };
}

const loopRoute: RouteKey = { name: "Test Loop", routeM: LOOP_M, leadinM: LEADIN_M };
const loop = buildCourse({ route: loopRoute }, [{ route: loopRoute, track: track((d) => loopRideAltitude(d), LEADIN_M + LOOP_M) }]) as CourseProfile;
const finishRoute: RouteKey = { name: "Hill Out", routeM: FINISH_ROUTE_M, leadinM: 0 };
const finish = buildCourse({ route: finishRoute }, [{ route: finishRoute, track: track(finishAltitude, FINISH_ROUTE_M) }]) as CourseProfile;
const road = { params: { ...DEFAULT_RIDE_PARAMS, riderKg: 72 }, speedRatio: 1.1 };

describe("coach facts", () => {
  const at = (positionM: number, profile = loop): CourseContext => ({ profile, road, positionM });

  it("sends at most three features, rounded, and the finish when it is within reach", () => {
    const facts = buildAheadFacts(at(11_000, finish), { finishM: FINISH_ROUTE_M, powerW: 260 });
    expect(facts).toEqual({ withinKm: 1, features: [{ kind: "climb", inKm: 0, lengthKm: 1, gradePct: 4, estS: expect.any(Number) }], finishInKm: 1, powerW: 260 });
    const many = buildAheadFacts(at(0), {});
    expect(many?.features.length).toBeLessThanOrEqual(MAX_FEATURES);
  });

  it("gives a climb of more than 10 km its whole length, and its whole time to the top", () => {
    // 2 km on the flat, then 14 km at 6 %.
    const route: RouteKey = { name: "Long Climb", routeM: 16_000, leadinM: 0 };
    const altitude = (m: number) => (m < 2000 ? 0 : 0.06 * (m - 2000));
    const profile = buildCourse({ route }, [{ route, track: track(altitude, 16_000) }]) as CourseProfile;
    const facts = buildAheadFacts(at(1000, profile), { finishM: 16_000, powerW: 250 });
    expect(facts).toMatchObject({ withinKm: 10, features: [{ kind: "climb", inKm: 1, lengthKm: 14, gradePct: 6 }] });
    expect(facts?.finishInKm).toBeUndefined();
    expect(nextClimb(at(3000, profile), 16_000)).toMatchObject({ inKm: 0, lengthKm: 13, gradePct: 6 });
    expect(topClock(at(3000, profile))?.(250)).toBeCloseTo(courseSeconds(profile, 3000, 16_000, 250, road) as number, 0);
    // A climb that starts further than 10 km is still too far to be said.
    expect(nextClimb(at(1000, buildCourse({ route: finishRoute }, [{ route: finishRoute, track: track((m) => finishAltitude(m - 1500), FINISH_ROUTE_M) }]) as CourseProfile))).toBeUndefined();
  });

  it("gives the next climb for the context, before the finish in a race", () => {
    expect(nextClimb(at(LEADIN_M + 1000))).toMatchObject({ kind: "climb", inKm: 2, lengthKm: 1.5, gradePct: 5 });
    expect(nextClimb(at(LEADIN_M + 1000), LEADIN_M + 2000)).toBeUndefined();
  });
});

describe("the question", () => {
  it("understands what's ahead in English and in French", () => {
    for (const q of ["what's ahead?", "what's coming up?", "is there a climb coming?", "how long is the climb?", "next climb?", "what's the road like ahead?"]) {
      expect(parseQuestion(q).intent, q).toBe("ahead");
    }
    for (const q of ["qu'est-ce qui arrive ?", "c'est quoi la suite du parcours ?", "la prochaine bosse ?", "ça monte encore longtemps ?", "y a-t-il une montée ?"]) {
      expect(parseQuestion(q).intent, q).toBe("ahead");
    }
  });

  it("leaves the group, the rider and the attack questions alone", () => {
    expect(parseQuestion("should I bridge to the group ahead?").intent).toBe("bridge");
    expect(parseQuestion("who's ahead?").intent).toBe("rival");
    expect(parseQuestion("can I attack on the climb?").intent).toBe("attack");
  });
});

const model = { cp: 250, wPrime: 20_000 };
const ctx: AnswerContext = {
  model,
  power: { status: "ok", value: 250 },
  balanceJ: 12_000,
  avg30s: 250,
  avg3min: 250,
  progress: { remainingM: 3000, speedKmh: 40 },
};
const roundTrip = (r: CoachRequest) => validateCoachRequest(JSON.parse(JSON.stringify(r)));

describe("answers on a known road", () => {
  const course: CourseContext = { profile: finish, road, positionM: 9000 };

  it("answers what's ahead from the profile, with about", () => {
    const r = prepareAnswer("what's ahead?", { ...ctx, course });
    if (r.kind !== "ready") throw new Error(r.text);
    expect(r.request.kind).toBe("ahead");
    expect(r.quickText).toMatch(/^Climb in 1 km: 2 km at 4%, about \d+ min/);
    expect(roundTrip(r.request)).toEqual(r.request);
    const fr = prepareAnswer("qu'est-ce qui arrive ?", { ...ctx, course, language: "fr" });
    if (fr.kind !== "ready") throw new Error(fr.text);
    expect(fr.quickText).toMatch(/^Montée dans 1 km : 2 km à 4 %, environ/);
  });

  it("gives a climb no time at a stop or while coasting: nobody climbs at that effort", () => {
    const ahead = (avg3min: number, course: CourseContext) => {
      const r = prepareAnswer("what's ahead?", { ...ctx, power: { status: "ok", value: 0 }, avg30s: 0, avg3min, course });
      if (r.kind !== "ready") throw new Error(r.text);
      expect(roundTrip(r.request)).toEqual(r.request);
      return r.quickText;
    };
    expect(ahead(2, course)).toBe("Climb in 1 km: 2 km at 4%.");
    expect(ahead(180, course)).toMatch(/^Climb in 1 km: 2 km at 4%, about \d+ min/);
    // Coasting is how a descent is ridden.
    expect(ahead(2, { profile: loop, road, positionM: LEADIN_M + 5500 })).toMatch(/^On a descent: 1 km at 5%, about 1 min \d+ s\.$/);
  });

  it("refuses what's ahead on an unknown road, or a profile whose passes disagree", () => {
    expect(prepareAnswer("what's ahead?", ctx)).toMatchObject({ kind: "refuse", text: expect.stringContaining("unknown") });
    const low = { ...course, profile: { ...finish, confidence: "low" as const } };
    expect(prepareAnswer("what's ahead?", { ...ctx, course: low }).kind).toBe("refuse");
    expect(prepareAnswer("qu'est-ce qui arrive ?", { ...ctx, language: "fr" })).toMatchObject({ kind: "refuse", text: expect.stringContaining("Parcours inconnu") });
  });

  it("estimates the time to the finish on the road, and says which basis it used", () => {
    const bySpeed = prepareAnswer("can I attack?", ctx);
    const byCourse = prepareAnswer("can I attack?", { ...ctx, course });
    if (bySpeed.kind !== "ready" || byCourse.kind !== "ready") throw new Error();
    const a = bySpeed.request as Extract<CoachRequest, { kind: "attack" }>;
    const b = byCourse.request as Extract<CoachRequest, { kind: "attack" }>;
    expect(a.facts.finishBasis).toBe("speed");
    expect(b.facts.finishBasis).toBe("course");
    // 2 km at 4 % ahead: longer than 3 km at 40 km/h.
    expect(b.facts.remainingS).toBeGreaterThan(a.facts.remainingS);
    expect(b.live?.finishBasis).toBe("course");
    expect(b.live).toMatchObject({ climbInKm: 1, climbKm: 2, climbPct: 4 });
    expect(roundTrip(b)).toEqual(b);
    const message = buildMessage(b);
    expect(message).toContain("(ridden on the known course profile)");
    expect(message).toContain("Next climb before the finish: in 1 km, 2 km at 4%.");
  });

  it("judges a power to the top of the climb over the time to that top, not to the finish", () => {
    const facts = (question: string, context: AnswerContext) => {
      const r = prepareAnswer(question, context);
      if (r.kind !== "ready") throw new Error(r.text);
      expect(roundTrip(r.request)).toEqual(r.request);
      return r.request;
    };
    const loopStart: AnswerContext = { ...ctx, course: { profile: loop, road, positionM: LEADIN_M + 3500 }, progress: { remainingM: 6000, speedKmh: 40 } };
    const top = facts("Can I hold 260 W to the top?", loopStart) as Extract<CoachRequest, { kind: "attack" }>;
    const all = facts("Can I hold 260 W?", loopStart) as Extract<CoachRequest, { kind: "attack" }>;
    // 1 km at 5 % left to climb, then a descent and flat road to the finish.
    expect(top.facts.targetDurationS).toBeGreaterThan(120);
    expect(top.facts.targetDurationS).toBeLessThan(all.facts.remainingS / 2);
    const power = facts("Quelle puissance jusqu'en haut ?", loopStart) as Extract<CoachRequest, { kind: "hold" }>;
    expect(power.facts.durationS).toBeLessThan(all.facts.remainingS / 2);
    expect(power.facts.durationAssumed).toBeUndefined();
    // Road unknown: how long that power holds, rather than a verdict to the finish.
    expect(facts("Can I hold 260 W to the top?", ctx)).toMatchObject({ kind: "hold", facts: { powerW: 260 } });
  });

  it("does not take the end of the known road for the top of a climb", () => {
    // 10 km at 6 % from 2 km to the finish, which the earlier ride left 3 km up.
    const route: RouteKey = { name: "Half Climbed", routeM: 12_000, leadinM: 0 };
    const altitude = (m: number) => 0.06 * Math.max(0, m - 2000);
    const known = (toM: number): CourseContext => ({ profile: buildCourse({ route }, [{ route, track: track(altitude, toM) }]) as CourseProfile, road, positionM: 4500 });
    const race: AnswerContext = { ...ctx, progress: { remainingM: 7500, speedKmh: 15 } };
    const quick = (question: string, more: Partial<AnswerContext> = {}) => {
      const r = prepareAnswer(question, { ...race, ...more });
      if (r.kind !== "ready") throw new Error(r.text);
      return r;
    };
    // The top is as unknown as on a road never ridden: not 500 m away, for an all-out effort.
    for (const question of ["how hard can I go to the top?", "can I hold 340 W to the top?"]) {
      expect(quick(question, { course: known(5000) }).quickText).toBe(quick(question).quickText);
    }
    expect(nextClimb(known(5000), 12_000)).toBeUndefined();
    const ahead = quick("what's ahead?", { course: known(5000) });
    expect(ahead.quickText).toBe("On a climb: 0.5 km at 6%. The known road stops there, the climb goes on.");
    expect(ahead.note).toBe("The known road stops there, the climb goes on.");
    expect(quick("qu'est-ce qui arrive ?", { course: known(5000), language: "fr" }).quickText).toBe(
      "Montée en cours : encore 500 m à 6 %. La montée continue après, mais je ne connais pas la suite.",
    );
    // Known to the end of the route, with a finish a little further.
    const whole = { course: known(12_000), progress: { remainingM: 7650, speedKmh: 15 } };
    expect(quick("what's ahead?", whole).quickText).toMatch(/^On a climb: 7\.5 km at 6%, about \d+ min \d+ s\.$/);
    expect(quick("how hard can I go to the top?", whole).quickText).toMatch(/^25\d W at most for (2\d|3\d) min\.$/);
  });

  it("keeps distance ÷ speed when the profile does not reach the finish", () => {
    const r = prepareAnswer("can I attack?", { ...ctx, course, progress: { remainingM: 5000, speedKmh: 40 } });
    if (r.kind !== "ready") throw new Error();
    expect((r.request as Extract<CoachRequest, { kind: "attack" }>).facts.finishBasis).toBe("speed");
  });

  it("answers what's ahead in a ride, without a finish", () => {
    const r = prepareAnswer("what's ahead?", { ...ctx, mode: "ride", course: { profile: loop, road, positionM: LEADIN_M + 1000 } });
    if (r.kind !== "ready") throw new Error();
    const facts = (r.request as Extract<CoachRequest, { kind: "ahead" }>).facts;
    expect(facts.finishInKm).toBeUndefined();
    expect(facts.features[0]).toMatchObject({ kind: "climb", inKm: 2 });
    expect(buildContext(r.request).some((l) => l.startsWith("Next climb"))).toBe(false);
  });

  it("writes a quiet road and a climb under way", () => {
    expect(aheadText({ withinKm: 5, features: [] })).toBe("Nothing steep in the next 5 km.");
    expect(aheadText({ withinKm: 2.5, features: [], finishInKm: 2.5 }, "fr")).toBe("Rien de raide jusqu’à l’arrivée, dans 2,5 km.");
    expect(aheadText({ withinKm: 3, features: [{ kind: "climb", inKm: 0, lengthKm: 0.8, gradePct: 6.2, estS: 150 }] })).toBe(
      "On a climb: 0.8 km at 6.2%, about 2 min 30 s.",
    );
  });
});

describe("validation", () => {
  const request = {
    kind: "ahead",
    facts: { withinKm: 10, features: [{ kind: "climb", inKm: 2, lengthKm: 1.5, gradePct: 5, estS: 300 }], finishInKm: 8, powerW: 250 },
    live: { balancePercent: 60, finishBasis: "course", climbInKm: 2, climbKm: 1.5, climbPct: 5 },
  };

  it("accepts bounded facts and drops unknown fields", () => {
    const v = validateCoachRequest({ ...request, facts: { ...request.facts, lat: 45.1 } });
    expect(v.kind).toBe("ahead");
    expect(v.facts).not.toHaveProperty("lat");
    expect(v.live).toMatchObject({ finishBasis: "course", climbPct: 5 });
  });

  it("rejects too many features, an unknown kind or basis, and out-of-range values", () => {
    const feature = request.facts.features[0];
    const bad = [
      { ...request, facts: { ...request.facts, features: [feature, feature, feature, feature] } },
      { ...request, facts: { ...request.facts, features: [{ ...feature, kind: "cobbles" }] } },
      { ...request, facts: { ...request.facts, features: [{ ...feature, gradePct: 60 }] } },
      { ...request, facts: { ...request.facts, features: "climb" } },
      { ...request, facts: { ...request.facts, withinKm: 500 } },
      { ...request, live: { ...request.live, finishBasis: "guess" } },
      { ...request, live: { ...request.live, climbPct: -3 } },
      { kind: "attack", facts: { verdict: "go", targetPower: 300, attackSeconds: 60, remainingS: 600, balancePercent: 50, maxPowerToFinish: 300, profileLikelyLow: false, finishBasis: "map" } },
    ];
    for (const b of bad) expect(() => validateCoachRequest(b)).toThrow();
  });
});
