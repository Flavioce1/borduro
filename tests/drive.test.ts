import { expect, test } from "vitest";
import { CASSETTE, ENGAGED, GUIDE, TENSION, chainTravel, gearRotation, pedalRotation } from "../app/renderer/src/three/drive";

test("one crank turn pulls 50 half-inch pitches through every sprocket", () => {
  const turn = 2 * Math.PI;
  expect(chainTravel(turn)).toBeCloseTo(635);
  expect(gearRotation(turn, CASSETTE[ENGAGED]!) / turn).toBeCloseTo(-50 / 18);
  expect(gearRotation(turn, TENSION) / turn).toBeCloseTo(-50 / 13);
  expect(gearRotation(turn, -GUIDE) / turn).toBeCloseTo(50 / 11);
});

test("both unloaded pedals hang tail down throughout the stroke", () => {
  for (const side of [-1, 1]) {
    for (let i = 0; i <= 32; i++) {
      const travel = i * Math.PI / 8;
      const tilt = pedalRotation(travel, side) - travel;
      expect(tilt).toBeGreaterThan(0.12);
      expect(tilt).toBeLessThan(0.24);
    }
  }
});
