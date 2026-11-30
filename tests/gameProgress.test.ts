import { describe, expect, it } from "vitest";
import { estimateRemaining, progressFromSamples } from "../src/race/gameProgress";
import type { Sample } from "../src/types";

/** 10 minutes a 36 km/h (10 m/s) : 6000 m parcourus. */
function ride(): Sample[] {
  const out: Sample[] = [];
  for (let t = 0; t <= 600; t++) out.push({ t, power: 250, distanceM: t * 10 });
  return out;
}

describe("progressFromSamples", () => {
  it("donne la distance et la vitesse moyenne recente", () => {
    const p = progressFromSamples(1_000_000, ride());
    expect(p).toEqual({ distanceM: 6000, speedKmh: 36, lastSampleMs: 1_000_000 + 600_000 });
  });
  it("renvoie undefined sans distance dans le fichier", () => {
    expect(progressFromSamples(0, [{ t: 0, power: 200 }])).toBeUndefined();
  });
});

describe("estimateRemaining", () => {
  const progress = { distanceM: 6000, speedKmh: 36, lastSampleMs: 100_000 };

  it("retire la distance faite depuis le depart et compense le retard du fichier", () => {
    // depart donne a 1000 m ; fichier en retard de 20 s a 10 m/s = 200 m de plus
    const r = estimateRemaining(20_000, 1000, progress, 120_000);
    expect(r).toEqual({ remainingM: 20_000 - (5000 + 200), lagS: 20 });
  });

  it("ne descend jamais sous zero", () => {
    expect(estimateRemaining(3000, 0, progress, 100_000)?.remainingM).toBe(0);
  });

  it("refuse un fichier trop ancien plutot que d'inventer", () => {
    expect(estimateRemaining(20_000, 0, progress, 100_000 + 91_000)).toBeUndefined();
  });
});
