import { describe, expect, it } from "vitest";
import { boxesFromMap, decodeText, detectorInput, readerInput, wideBlanks, type Token } from "../src/screen/ocr";
import { readDisplay, type DisplayValues } from "../src/screen/display";
import { ScreenTracker } from "../src/screen/tracker";

/** "text score x,y wxh" in thousandths of the window, as read on public screenshots of each game. */
const tokens = (...lines: string[]): Token[] =>
  lines.map((line) => {
    const [text, score, at, size, cut] = line.split(" ") as [string, string, string, string, string?];
    const [x, y] = at.split(",").map(Number) as [number, number];
    const [w, h] = size.split("x").map(Number) as [number, number];
    return { text, score: Number(score), x: x / 1000, y: y / 1000, w: w / 1000, h: h / 1000, ...(cut && { cut: true }) };
  });

const ROUVY = [
  "AVG 1.00 180,762 15x19", "217 1.00 79,748 59x73", "W 0.99 144,748 19x73", "198 1.00 180,781 22x27",
  "80 1.00 195,909 19x33", "19.7 1.00 42,909 35x35", "140 1.00 115,910 29x32", "9 0.48 170,914 6x24",
  "8.45 1.00 365,935 26x26", "km 1.00 396,935 17x26", "→ 0.71 425,935 7x26", "14.52 1.00 442,935 36x26", "km 1.00 484,935 14x26",
  "111 1.00 529,936 23x25", "202 1.00 596,936 21x25", "m 0.99 625,936 7x25",
  "KM/H 0.62 54,941 25x23", "Z3 1.00 112,940 13x24", "BPM 1.00 127,940 19x24", "RPM 1.00 198,941 16x22",
];
const MYWHOOSH = [
  "01:05 1.00 419,42 55x45", "32 0.95 525,97 21x51", "106 1.00 352,101 33x43", "0 0.49 403,101 10x45", "55 1.00 424,101 27x45",
  "55 0.99 255,114 19x41", "W 0.91 277,114 9x41", "01:56 1.00 602,117 38x35",
  "23 0.99 369,174 14x32", "km/h 0.98 383,174 29x32", "70 0.99 423,174 14x32", "W(Avg) 0.98 440,174 36x32",
  "2 0.74 492,175 7x31", "0.4 0.96 504,175 19x31", "km 0.98 528,175 14x31",
];
const plain = (v: DisplayValues) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x?.value]));
const without = (lines: string[], text: string, ...added: string[]) => [...lines.filter((l) => !l.startsWith(`${text} `)), ...added];

describe("reading a game's display", () => {
  it("takes the rider's values on Rouvy, not the average or the route figures", () => {
    const read = readDisplay("rouvy", tokens(...ROUVY));
    expect(plain(read)).toEqual({ distanceKm: 8.45, speedKmh: 19.7, powerW: 217, hr: 140, cadence: 80 });
    expect(read.distanceKm?.decimals).toBe(2);
  });

  it("takes the values without units on MyWhoosh from their place, icons and workout targets left out", () => {
    expect(plain(readDisplay("mywhoosh", tokens(...MYWHOOSH)))).toEqual({ distanceKm: 0.4, speedKmh: 23, powerW: 55, hr: 106, cadence: 32 });
  });

  it("reads a number glued to its unit", () => {
    expect(readDisplay("rouvy", tokens(...without(without(ROUVY, "217"), "W", "217W 0.99 80,746 78x76"))).powerW?.value).toBe(217);
  });

  it("converts miles", () => {
    const miles = MYWHOOSH.map((l) => l.replace(/^km\/h/, "mph").replace(/^km /, "mi "));
    const read = readDisplay("mywhoosh", tokens(...miles));
    expect(read.speedKmh?.value).toBeCloseTo(37.01, 1);
    expect(read.distanceKm?.value).toBeCloseTo(0.644, 2);
  });

  it("leaves out a number read badly, malformed, or cut in two", () => {
    expect(readDisplay("mywhoosh", tokens(...without(MYWHOOSH, "0.4", "20.4 0.74 492,175 31x31"))).distanceKm).toBeUndefined();
    expect(readDisplay("mywhoosh", tokens(...without(MYWHOOSH, "0.4", "2.0.4 0.99 492,175 31x31"))).distanceKm).toBeUndefined();
    const cut = [...without(without(MYWHOOSH, "55"), "0"), "5 1.00 423,97 11x51", "5 1.00 436,97 11x51 cut"];
    expect(readDisplay("mywhoosh", tokens(...cut)).powerW).toBeUndefined();
  });

  it("never takes MyWhoosh's average speed for the speed", () => {
    expect(readDisplay("mywhoosh", tokens("0.0 1.00 380,174 30x30", "km/h 1.00 420,174 30x30", "(avg) 1.00 455,174 30x30"))).toEqual({});
  });
});

describe("following a display over time", () => {
  const v = (value: number, decimals = 0) => ({ value, decimals });
  const ride = (tracker: ScreenTracker, from: number, seconds: number, km: (s: number) => number, extra: DisplayValues = { speedKmh: v(36) }) => {
    let last;
    for (let s = 0; s < seconds; s++) last = tracker.add({ distanceKm: v(Number(km(s).toFixed(2)), 2), ...extra }, from + s * 1000);
    return last;
  };

  it("gives the very number shown", () => {
    const last = ride(new ScreenTracker("rouvy"), 0, 10, (s) => 24.8 + s * 0.01);
    expect(last).toMatchObject({ game: "rouvy", distanceM: 24890, distanceDecimals: 2, speedKmh: 36 });
  });

  it("does not follow a misread digit", () => {
    const tracker = new ScreenTracker("rouvy");
    ride(tracker, 0, 5, (s) => 8 + s * 0.01, { speedKmh: v(36), hr: v(152) });
    const last = tracker.add({ distanceKm: v(80.5, 2), speedKmh: v(3), hr: v(52) }, 5000);
    expect(last).toMatchObject({ distanceM: 8040, speedKmh: 36, hr: 152 });
  });

  it("follows a real change after it is confirmed", () => {
    const tracker = new ScreenTracker("rouvy");
    for (let s = 0; s < 3; s++) tracker.add({ powerW: v(200) }, s * 1000);
    expect(tracker.add({ powerW: v(800) }, 3000)?.powerW).toBe(200);
    expect(tracker.add({ powerW: v(820) }, 4000)?.powerW).toBe(820);
  });

  it("drops a value that is no longer read", () => {
    const tracker = new ScreenTracker("rouvy");
    ride(tracker, 0, 5, () => 8);
    expect(tracker.current(8000)?.distanceM).toBe(8000);
    expect(tracker.current(9000)).toBeUndefined();
  });

  it("does not take a distance to go for the distance ridden", () => {
    const tracker = new ScreenTracker("rouvy");
    expect(ride(tracker, 0, 2, () => 8.45)?.distanceM).toBe(8450);
    expect(ride(tracker, 2000, 30, (s) => 8.44 - s * 0.006)?.distanceM).toBeUndefined();
  });

  it("starts again from zero on a new ride", () => {
    const tracker = new ScreenTracker("mywhoosh");
    ride(tracker, 0, 5, (s) => 12 + s * 0.01);
    const last = ride(tracker, 60_000, 8, (s) => s * 0.01);
    expect(last?.distanceM).toBe(70);
    expect(last?.rideStartMs).toBeGreaterThanOrEqual(60_000);
  });

  it("measures the average speed of the last minutes on the distance", () => {
    expect(ride(new ScreenTracker("rouvy"), 0, 120, (s) => s * 0.01)?.trendSpeedKmh).toBeCloseTo(36, 0);
  });
});

describe("text reader", () => {
  const CHARACTERS = [..."0123456789."];
  /** Probabilities with one character at each given step. */
  const line = (steps: number, ...read: [string, number, number?][]) => {
    const classes = CHARACTERS.length + 2;
    const out = new Float32Array(steps * classes);
    for (let s = 0; s < steps; s++) out[s * classes] = 0.2;
    for (const [c, step, score = 1] of read) out[step * classes + (c === " " ? classes - 1 : CHARACTERS.indexOf(c) + 1)] = score;
    return decodeText(out, steps, classes, CHARACTERS);
  };

  it("cuts a line at spaces and keeps the least certain character's score", () => {
    const [a, b] = line(20, ["1", 2], ["5", 5, 0.9], [" ", 8], ["7", 12]);
    expect(a).toMatchObject({ text: "15" });
    expect(a?.score).toBeCloseTo(0.9);
    expect(b).toMatchObject({ text: "7", score: 1 });
  });

  it("separates an icon read as a digit from the value next to it", () => {
    expect(line(30, ["2", 3, 0.7], ["5", 9], ["5", 12])).toMatchObject([{ text: "2" }, { text: "55", cut: true }]);
    // Too uncertain for a digit, or a zero no number starts with.
    for (const icon of [["2", 3, 0.4], ["0", 3, 1]] as const) expect(line(30, [...icon], ["5", 9], ["5", 12])[1]?.cut).toBeUndefined();
    expect(line(30, ["5", 3], ["5", 6]).map((p) => p.text)).toEqual(["55"]);
  });

  it("knows from the pixels that an icon stands apart", () => {
    // White strokes on black, 40 pixels high: one, a blank of 14 pixels, then two close together.
    const data = new Uint8Array(100 * 40 * 4);
    for (const x of [10, 26, 31]) for (let y = 5; y < 35; y++) for (let i = 0; i < 6; i++) data.fill(255, (y * 100 + x + i) * 4, (y * 100 + x + i) * 4 + 4);
    const blanks = wideBlanks({ data, width: 100, height: 40, order: "rgba" }, { x: 8, y: 0, w: 32, h: 36 });
    expect(blanks).toHaveLength(1);
    const classes = CHARACTERS.length + 2;
    const out = new Float32Array(32 * classes);
    for (const [step, digit] of [[5, 2], [19, 5], [25, 6]] as const) out[step * classes + digit + 1] = 1;
    expect(decodeText(out, 32, classes, CHARACTERS, blanks).map((p) => [p.text, p.cut])).toEqual([["2", undefined], ["56", true]]);
  });

  it("finds the box of a text in the detector's map", () => {
    const map = new Float32Array(100 * 50);
    for (let y = 20; y < 30; y++) for (let x = 40; x < 60; x++) map[y * 100 + x] = 0.9;
    const [box, ...others] = boxesFromMap(map, 100, 50, { x: 1000, y: 0, w: 200, h: 100 });
    expect(others).toHaveLength(0);
    expect(box!.x).toBeCloseTo(1070);
    expect(box!.y).toBeCloseTo(30);
    expect(box!.w).toBeCloseTo(60);
    expect(box!.h).toBeCloseTo(40);
  });

  it("feeds the models blue, green, red whatever the source order", () => {
    const pixel = { width: 1, height: 1 };
    const whole = { x: 0, y: 0, w: 1, h: 1 };
    const rgba = readerInput({ ...pixel, order: "rgba", data: new Uint8Array([255, 0, 0, 255]) }, whole);
    const bgra = readerInput({ ...pixel, order: "bgra", data: new Uint8Array([0, 0, 255, 255]) }, whole);
    expect(rgba.dims).toEqual([1, 3, 48, 48]);
    expect(rgba.data).toEqual(bgra.data);
    expect([rgba.data[0], rgba.data.at(-1)]).toEqual([-1, 1]);
    expect(detectorInput({ width: 960, height: 270, order: "rgba", data: new Uint8Array(960 * 270 * 4) }, { x: 0, y: 0, w: 960, h: 270 }).dims).toEqual([1, 3, 256, 960]);
  });
});
