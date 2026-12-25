import { describe, expect, it, vi } from "vitest";
import { maxPowerFor } from "../src/engine/shortEfforts";
import { DEFAULT_RIDE_PARAMS } from "../src/game/virtualSpeed";
import { buildCourse, type CourseProfile } from "../src/race/course";
import { finishClock, gradesBetween, maxPowerOnCourse, secondsOnGrades, type RoadModel } from "../src/race/timeToFinish";
import { Random } from "./fixtures/random";

const speeds = vi.hoisted(() => ({ solved: 0 }));
vi.mock("../src/game/virtualSpeed", async (load) => {
  const real = await load<typeof import("../src/game/virtualSpeed")>();
  return {
    ...real,
    steadySpeedMs: (...args: Parameters<typeof real.steadySpeedMs>) => {
      speeds.solved += 1;
      return real.steadySpeedMs(...args);
    },
  };
});

/** Stretches of 200 m to 4 km, up and down by at most `steepestPct`, with the altitude to 0.1 m as the index keeps it. */
function longRoad(random: Random, km: number, steepestPct: number): CourseProfile {
  const routeM = km * 1000;
  const altM: number[] = [];
  let altitude = 50;
  let grade = 0;
  let leftM = 0;
  for (let m = 0; m <= routeM; m += 20) {
    altM.push(Math.round((altitude + 0.2 * random.next()) * 10) / 10);
    if (leftM <= 0) {
      leftM = random.int(200, 4000);
      grade = (random.next() * 2 - 1) * steepestPct;
    }
    altitude += grade * 0.2;
    leftM -= 20;
  }
  const route = { name: "Made up", routeM, leadinM: 0 };
  const course = buildCourse({ route }, [{ route, track: { fromM: 0, stepM: 20, altM } }]);
  if (!course) throw new Error("no course");
  return course;
}

/** A six-hour race asks for the highest power to the finish with 200 km to go: at every question, and for the alerts. */
describe("the highest power to a finish hours away", () => {
  it.each([
    { km: 30, steepestPct: 8 },
    { km: 60, steepestPct: 14 },
    { km: 100, steepestPct: 3 },
    { km: 160, steepestPct: 8 },
    { km: 250, steepestPct: 0.5 },
    { km: 250, steepestPct: 12 },
  ])("is the one of every 20 m of the road, to a watt and a second: $km km, up to $steepestPct %", ({ km, steepestPct }) => {
    const random = new Random(km + steepestPct);
    const course = longRoad(random, km, steepestPct);
    const road: RoadModel = { params: { ...DEFAULT_RIDE_PARAMS, riderKg: random.int(50, 100) }, speedRatio: 0.9 + random.next() * 0.5 };
    const model = { cp: random.int(150, 380), wPrime: 20_000 };
    const fromM = random.next() * 2000;
    const steps = gradesBetween(course, fromM, km * 1000);
    const clock = finishClock(course, fromM, km * 1000, road);
    if (!steps || !clock) throw new Error("no road");
    const everyStep = (powerW: number) => secondsOnGrades(steps, powerW, road);

    for (const share of [0.5, 0.75, 1.1]) {
      const powerW = Math.round(share * model.cp);
      expect(Math.abs(clock(powerW) - everyStep(powerW))).toBeLessThan(1);
    }
    const power = maxPowerOnCourse(model, 12_000, clock);
    const lasts = (powerW: number) => powerW <= maxPowerFor(model, 12_000, everyStep(powerW));
    expect(lasts(power - 1)).toBe(true);
    expect(lasts(power + 1)).toBe(false);
  });

  it("asks for hardly more speeds on 250 km than on 30 km", () => {
    const solved = (km: number) => {
      const clock = finishClock(longRoad(new Random(1), km, 8), 0, km * 1000, { params: { ...DEFAULT_RIDE_PARAMS, riderKg: 72 }, speedRatio: 1.1 });
      if (!clock) throw new Error("no clock");
      speeds.solved = 0;
      maxPowerOnCourse({ cp: 250, wPrime: 20_000 }, 12_000, clock);
      return speeds.solved;
    };
    // One for every 20 m and every power tried would be 150,000.
    expect(solved(250)).toBeLessThan(15_000);
    expect(solved(250)).toBeLessThan(2 * solved(30));
  });
});
