import { describe, expect, it } from "vitest";
import { RaceSession } from "../src/live/session";

const model = { cp: 200, wPrime: 20000 };

describe("RaceSession", () => {
  it("vide la reserve au-dessus de la CP (300 W pendant 100 s = 10 000 J)", () => {
    const s = new RaceSession(model);
    for (let t = 0; t <= 100; t++) s.addPower(300, t);
    expect(s.balanceJ).toBeCloseTo(10000);
    expect(s.balancePercent).toBeCloseTo(50);
  });

  it("calcule la moyenne 30 s ponderee par le temps", () => {
    const s = new RaceSession(model);
    for (let t = 0; t <= 60; t++) s.addPower(t <= 30 ? 100 : 400, t);
    expect(s.average(30)).toBeCloseTo(400);
    expect(s.average(60)).toBeCloseTo(250);
  });

  it("n'invente pas une moyenne sans assez de mesures", () => {
    const s = new RaceSession(model);
    for (let t = 0; t <= 10; t++) s.addPower(250, t);
    expect(s.average(30)).toBeUndefined();
  });

  it("compte un trou de capteur sans toucher la reserve", () => {
    const s = new RaceSession(model);
    s.addPower(300, 0);
    s.addPower(300, 1);
    const before = s.balanceJ;
    s.addPower(300, 21); // 20 s sans mesure
    expect(s.gapS).toBe(20);
    expect(s.balanceJ).toBe(before);
  });

  it("resume la course", () => {
    const s = new RaceSession(model);
    for (let t = 0; t <= 100; t++) s.addPower(300, t);
    const r = s.summary();
    expect(r.durationS).toBe(100);
    expect(r.avgPower).toBeCloseTo(300);
    expect(r.minBalancePercent).toBeCloseTo(50);
  });
});
