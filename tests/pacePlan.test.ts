import { describe, expect, it } from "vitest";
import { fitCriticalPower } from "../src/engine/criticalPower";
import { WBalanceTracker } from "../src/engine/wBalance";
import { DEFAULT_RIDE_PARAMS } from "../src/game/virtualSpeed";
import { buildCourse, type AltitudeTrack, type CourseProfile, type RouteKey } from "../src/race/course";
import { pacePlan, type PacePlan, type PacePlanInput } from "../src/race/pacePlan";
import { courseSeconds } from "../src/race/timeToFinish";
import { finishAltitude, FINISH_ROUTE_M, LEADIN_M, LOOP_M, loopRideAltitude } from "./fixtures/syntheticCourse";

function track(altitude: (m: number) => number, toM: number): AltitudeTrack {
  const altM: number[] = [];
  for (let d = 0; d <= toM; d += 20) altM.push(altitude(d));
  return { fromM: 0, stepM: 20, altM };
}
function courseOf(altitude: (m: number) => number, routeM: number, leadinM = 0): CourseProfile {
  const route: RouteKey = { name: "Made up", routeM, leadinM };
  return buildCourse({ route }, [{ route, track: track(altitude, leadinM + routeM) }]) as CourseProfile;
}
const loop = courseOf(loopRideAltitude, LOOP_M, LEADIN_M);
const hill = courseOf(finishAltitude, FINISH_ROUTE_M);
const flat = courseOf(() => 10, 120_000);

/** A made-up rider: CP 247 W, W′ 19.7 kJ, 72 kg. */
const model = { cp: 247, wPrime: 19_700 };
const rider = { model, weightKg: 72, bests: { best5sW: 965, best1minW: 512 } };
function planOf(input: Partial<PacePlanInput> & Pick<PacePlanInput, "toM">): PacePlan {
  const result = pacePlan({ course: loop, ...rider, ...input });
  if (!result.ok) throw new Error(result.reason);
  return result.plan;
}
const twoLaps = LEADIN_M + 2 * LOOP_M;

describe("pacePlan", () => {
  it("covers the course from the start to the finish without a hole", () => {
    const { sections, startM, endM, seconds } = planOf({ toM: twoLaps });
    expect(startM).toBe(0);
    expect(endM).toBe(twoLaps);
    sections.forEach((s, i) => expect(s.startM).toBe(i === 0 ? 0 : sections[i - 1]?.endM));
    expect(sections.at(-1)).toMatchObject({ endM: twoLaps, finale: true, kind: "flat" });
    expect(sections.filter((s) => s.kind === "climb")).toHaveLength(2);
    expect(sections.reduce((sum, s) => sum + s.seconds, 0)).toBeCloseTo(seconds, 3);
  });

  it("asks for more uphill and less downhill than on the flat", () => {
    const { sections } = planOf({ toM: twoLaps });
    const power = (kind: string) => sections.find((s) => s.kind === kind && !s.finale)?.powerW as number;
    expect(power("climb")).toBeGreaterThan(power("flat"));
    expect(power("descent")).toBeLessThan(power("flat"));
  });

  it("keeps a quarter of the reserve until the finale and a tenth on the line", () => {
    for (const [course, toM] of [[loop, twoLaps], [hill, FINISH_ROUTE_M], [flat, 20_000], [flat, 2000]] as const) {
      const plan = planOf({ course, toM });
      const finaleM = plan.sections.at(-1)?.startM as number;
      for (const p of plan.points) if (p.m <= finaleM) expect(p.reservePct).toBeGreaterThanOrEqual(25);
      expect(plan.finishReservePct).toBeGreaterThanOrEqual(10);
      // The plan uses what the rider has: it does not end fresh.
      expect(plan.finishReservePct).toBeLessThan(30);
    }
  });

  it("gives the time and the reserve of the powers it shows", () => {
    const plan = planOf({ toM: twoLaps });
    const road = { params: { ...DEFAULT_RIDE_PARAMS, riderKg: 72 }, speedRatio: 1 };
    const reserve = new WBalanceTracker(model);
    for (const s of plan.sections) {
      expect(Number.isInteger(s.powerW)).toBe(true);
      expect(courseSeconds(loop, s.startM, s.endM, s.powerW, road)).toBeCloseTo(s.seconds, 3);
      for (let left = s.seconds; left > 0; left -= 1) reserve.update(s.powerW, Math.min(1, left));
      expect(Math.abs(reserve.percent - s.reserveEndPct)).toBeLessThan(0.5);
    }
  });

  it("is faster than the same average power held all the way", () => {
    const plan = planOf({ toM: twoLaps });
    const road = { params: { ...DEFAULT_RIDE_PARAMS, riderKg: 72 }, speedRatio: 1 };
    expect(plan.seconds).toBeLessThan(courseSeconds(loop, 0, twoLaps, plan.averageW, road) as number);
  });

  it("ends on the final climb when the finish rises", () => {
    const last = planOf({ course: hill, toM: FINISH_ROUTE_M }).sections.at(-1);
    expect(last).toMatchObject({ kind: "climb", finale: true, endM: FINISH_ROUTE_M });
  });

  it("asks for less power past an hour, not critical power for hours", () => {
    const hour = planOf({ course: flat, toM: 36_000 });
    const long = planOf({ course: flat, toM: 120_000 });
    expect(hour.averageW).toBeGreaterThan(model.cp);
    expect(long.seconds).toBeGreaterThan(3 * 3600);
    expect(long.averageW).toBeLessThan(0.92 * model.cp);
  });

  it("stays within the rider's best minute in a very short race", () => {
    expect(planOf({ course: flat, toM: 1000, bests: { best5sW: 700, best1minW: 380 } }).averageW).toBeLessThanOrEqual(380 * 1.05);
  });

  it("accepts a distance rounded just past the known road", () => {
    expect(planOf({ course: hill, toM: FINISH_ROUTE_M + 50 }).endM).toBe(FINISH_ROUTE_M);
  });

  it("says why there is no plan", () => {
    const reason = (input: Partial<PacePlanInput>) => pacePlan({ course: loop, toM: twoLaps, ...rider, ...input });
    expect(reason({ course: undefined })).toEqual({ ok: false, reason: "unknown-route" });
    expect(reason({ course: { ...loop, confidence: "low" } })).toEqual({ ok: false, reason: "passes-disagree" });
    expect(reason({ weightKg: undefined })).toEqual({ ok: false, reason: "no-weight" });
    expect(reason({ toM: 500 })).toEqual({ ok: false, reason: "too-short" });
    expect(reason({ course: hill, toM: 15_000 })).toEqual({ ok: false, reason: "partly-known", knownM: FINISH_ROUTE_M });
    expect(reason({ model: fitCriticalPower({ best5min: 262, best20min: 260 }) })).toEqual({ ok: false, reason: "doubtful-profile" });
    const elsewhere: RouteKey = { name: "Made up", routeM: LOOP_M, leadinM: 3000 };
    const unknownStart = buildCourse({ route: elsewhere }, [{ route: loop.route, track: track(loopRideAltitude, LEADIN_M + LOOP_M) }]);
    expect(reason({ course: unknownStart })).toEqual({ ok: false, reason: "unknown-start" });
  });
});
