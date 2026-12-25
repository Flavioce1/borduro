import { describe, expect, it } from "vitest";
import { assessAttack } from "../src/engine/assessAttack";
import { shortLimitKnown } from "../src/engine/shortEfforts";
import { DEFAULT_RIDE_PARAMS } from "../src/game/virtualSpeed";
import { buildCourse, type RouteKey } from "../src/race/course";
import { finishClock, maxPowerOnCourse, type FinishClock } from "../src/race/timeToFinish";
import { forSeeds, type Random } from "./fixtures/random";

/** A road of slopes from -6 to 10 %, and the time to ride its last stretch. */
function randomFinish(random: Random): FinishClock {
  const routeM = random.int(20, 400) * 20;
  const altM: number[] = [];
  let altitude = 50;
  let grade = 0;
  for (let m = 0; m <= routeM; m += 20) {
    altM.push(altitude);
    if (random.chance(0.05)) grade = random.next() * 16 - 6;
    altitude += grade * 0.2;
  }
  const route: RouteKey = { name: "Made up", routeM, leadinM: 0 };
  const course = buildCourse({ route }, [{ route, track: { fromM: 0, stepM: 20, altM } }]);
  // Half of the time in the last kilometre, where the short efforts count.
  const leftM = Math.max(1, random.next() * (random.chance(0.5) ? Math.min(1000, routeM) : routeM));
  const params = { ...DEFAULT_RIDE_PARAMS, riderKg: random.int(45, 110) };
  const clock = finishClock(course, routeM - leftM, routeM, { params, speedRatio: 0.8 + random.next() * 0.6 });
  if (!clock) throw new Error("no clock");
  return clock;
}

describe("the highest power to the finish on a known road", () => {
  it("is a power the coach says yes to, and a little more is one it says no to", async () => {
    await forSeeds(250, (random) => {
      const clock = randomFinish(random);
      const model = { cp: random.int(120, 420), wPrime: random.int(6000, 35_000) };
      const balanceJ = model.wPrime * (random.next() * 1.1 - 0.1);
      const best1minW = model.cp * (1.3 + random.next());
      const bests = random.chance(0.2) ? undefined : { best1minW, best5sW: best1minW * (1.1 + random.next()) };
      const power = maxPowerOnCourse(model, balanceJ, clock, bests);
      expect(power).toBeLessThanOrEqual(3000);
      const holds = (targetPower: number) =>
        assessAttack({ model, balanceJ, targetPower, remainingS: clock(targetPower), bests }).holdsToFinish;
      // 0.2 W: the clock rounds the power to 0.1 W.
      expect(holds(power - 0.2)).toBe(true);
      // Near the line, a rider whose short efforts are not known is told a power that holds, not the highest one.
      if (power < 2900 && shortLimitKnown(clock(power), bests)) expect(holds(power * 1.02 + 1)).toBe(false);
    });
  });

  it("is the best effort for the time it takes at that power, not at the higher one the reserve alone would allow", () => {
    // 300 m at 8 %: the reserve alone allows more than the rider's best efforts, and gets there sooner.
    const route: RouteKey = { name: "Wall", routeM: 2000, leadinM: 0 };
    const altM = Array.from({ length: 101 }, (_, i) => i * 1.6);
    const course = buildCourse({ route }, [{ route, track: { fromM: 0, stepM: 20, altM } }]);
    const clock = finishClock(course, 1700, 2000, { params: { ...DEFAULT_RIDE_PARAMS, riderKg: 70 }, speedRatio: 1 });
    if (!clock) throw new Error("no clock");
    const model = { cp: 230, wPrime: 24_000 };
    const bests = { best5sW: 900, best1minW: 400 };
    const power = maxPowerOnCourse(model, model.wPrime, clock, bests);
    const targetPower = Math.floor(power);
    expect(assessAttack({ model, balanceJ: model.wPrime, targetPower, remainingS: clock(targetPower), bests }).holdsToFinish).toBe(true);
  });
});
