import { afterEach, describe, expect, it } from "vitest";
import { imageFileName, pngBytes } from "../app/main/shareImage";
import { coarser, describeImage, imageName, NOTHING_PERSONAL, raceImage } from "../app/renderer/src/share/raceImage";
import type { RaceJournal } from "../app/shared/api";
import { setLanguage } from "../app/shared/i18n";

const race: RaceJournal = {
  date: "2026-12-20T12:00:00.000Z",
  source: "sensors",
  game: "mywhoosh",
  raceDistanceM: 31_600,
  summary: { durationS: 2841, avgPower: 244, minBalancePercent: 12, gapS: 0 },
  exchanges: [{ atS: 640, question: "can I follow Alex Martin?", quickText: "Alex Martin is at 4.2 W/kg", text: "Follow Alex Martin." }],
  alerts: [{ atS: 900, rule: "hr-lost", text: "Heart rate signal lost." }],
  trace: { startS: 0, stepS: 5, cp: 250, power: [200, null, 300], hr: [150, null, 160], reserve: [100, null, 90] },
  road: { distanceM: 31_640, route: "Demo Hills", altM: [20, 130, 60] },
};
const ALL = { heartRate: true, wattsPerKg: true, weight: true };
const labels = (r: RaceJournal, options = NOTHING_PERSONAL, kg?: number) => [...raceImage(r, options, kg).figures, ...raceImage(r, options, kg).personal].map((f) => f.label);

afterEach(() => setLanguage("en"));

describe("what the image of a race says", () => {
  it("shows the route, the distance ridden, the time and the average power", () => {
    const image = raceImage(race, NOTHING_PERSONAL, 72);
    expect(image).toMatchObject({ kind: "Race", title: "Demo Hills", date: "December 20, 2026", relief: { end: "31.6 km", highest: "Highest point 130 m" } });
    expect(image.figures).toEqual([
      { label: "Distance", value: "31.6", unit: "km" },
      { label: "Time ridden", value: "47:21" },
      { label: "Average power", value: "244", unit: "W" },
    ]);
  });

  it("hides heart rate, weight and W/kg until each is asked for", () => {
    const hidden = JSON.stringify(raceImage(race, NOTHING_PERSONAL, 72));
    for (const personal of ["155", "bpm", "kg", "72"]) expect(hidden).not.toContain(personal);
    expect(raceImage(race, { ...NOTHING_PERSONAL, heartRate: true }, 72).personal).toEqual([{ label: "Average heart rate", value: "155", unit: "bpm" }]);
    expect(raceImage(race, ALL, 72).personal.map((f) => `${f.value} ${f.unit}`)).toEqual(["155 bpm", "3.4 W/kg", "72 kg"]);
  });

  it("never carries the coach's words, another rider or the game", () => {
    const all = JSON.stringify(raceImage(race, ALL, 72)) + describeImage(raceImage(race, ALL, 72));
    expect(all).not.toMatch(/Martin|4\.2|signal|whoosh/i);
  });

  it("leaves out what is not known", () => {
    const { trace: _trace, road: _road, ...bare } = race;
    const old = { ...bare, summary: { ...race.summary, avgPower: undefined } };
    expect(raceImage(old, ALL)).toMatchObject({ title: "Indoor race", personal: [] });
    expect(raceImage(old, ALL)).not.toHaveProperty("relief");
    expect(raceImage(old, ALL)).not.toHaveProperty("power");
    // An older journal only knows the distance aimed for, which an interrupted race did not cover.
    expect(labels(old)).toEqual(["Race distance", "Time ridden"]);
    expect(labels({ ...old, interrupted: true })).toEqual(["Time ridden"]);
    // Nor does anything say, without a game, that the distance typed was ridden.
    expect(labels({ ...old, game: undefined, sensorsOnly: true })).toEqual(["Time ridden"]);
    expect(raceImage({ ...old, mode: "ride", raceDistanceM: 0 }, ALL)).toMatchObject({ kind: "Ride", title: "Indoor ride" });
    // The game's power was never read: no time was measured either.
    const unread = { ...race, summary: { durationS: 0, avgPower: undefined, minBalancePercent: 100, gapS: 0 } };
    expect(labels(unread)).toEqual(["Distance"]);
    expect(labels({ ...unread, road: undefined, game: undefined, sensorsOnly: true })).toEqual([]);
  });

  it("speaks French, and says when the race is a demo", () => {
    setLanguage("fr");
    expect(raceImage(race, NOTHING_PERSONAL)).toMatchObject({ kind: "Course", date: "20 décembre 2026", relief: { end: "31,6 km" } });
    expect(raceImage({ ...race, source: "replay ride.fit" }, NOTHING_PERSONAL).kind).toBe("Démo");
  });

  it("gives the time its distance took, when the ride began before its power was measured", () => {
    const joined = { ...race, road: { distanceM: 31_640, timeS: 3081 } };
    expect(raceImage(joined, NOTHING_PERSONAL).figures).toMatchObject([{ value: "31.6" }, { label: "Time ridden", value: "51:21" }, { value: "244" }]);
  });

  it("averages a long curve without filling its holes", () => {
    expect(coarser([100, 200, null, null, 300, null], 3)).toEqual({ values: [150, null, 300], every: 2 });
    expect(coarser([100, null], 3)).toEqual({ values: [100, null], every: 1 });
  });
});

describe("the image handed to the main process", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

  it("is a PNG or nothing", () => {
    expect([...pngBytes(png)]).toEqual([...png]);
    expect(() => pngBytes("text")).toThrow();
    expect(() => pngBytes(new Uint8Array([0x4d, 0x5a, 0x90]))).toThrow("Not a PNG image");
    expect(() => pngBytes(new Uint8Array(21 * 1024 * 1024))).toThrow("Not an image");
  });

  it("is named after the day of the race, without a folder", () => {
    expect(imageFileName(imageName(race))).toBe("borduro-2026-12-20.png");
    expect(imageFileName("../../etc/passwd")).toBe("etcpasswd.png");
    expect(imageFileName(undefined)).toBe("borduro.png");
  });
});
