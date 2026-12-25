import { describe, expect, it } from "vitest";
import { boxesFromMap, decodeNumber, decodeText, detectorInput, readerInput, wideBlanks, type Bitmap, type Box, type Token, type ValueField } from "../src/screen/ocr";
import { myWhooshSpeedUnit, readDisplay, type DisplayValues } from "../src/screen/display";
import { barValues, distanceText, speedText } from "../src/screen/mywhooshLayout";
import { readPicture } from "../src/screen/read";
import { ScreenTracker } from "../src/screen/tracker";

/** "text score x,y wxh" in thousandths of the window, as read on public screenshots of each game. */
const tokens = (...lines: string[]): Token[] =>
  lines.map((line) => {
    const [text, score, at, size, note] = line.split(" ") as [string, string, string, string, string?];
    const [x, y] = at.split(",").map(Number) as [number, number];
    const [w, h] = size.split("x").map(Number) as [number, number];
    return { text, score: Number(score), x: x / 1000, y: y / 1000, w: w / 1000, h: h / 1000, ...(note === "cut" ? { cut: true } : note && { field: note as ValueField, ...(note === "distanceKm" && { unit: "km" }) }) };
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
  // Located on the pixels, then read alone.
  "106 1.00 350,97 36x51 hr", "55 1.00 422,97 30x51 powerW", "32 1.00 523,97 25x51 cadence", "23 0.99 366,174 47x32 speedKmh", "0.4 0.99 502,175 23x31 distanceKm",
];
const plain = (v: DisplayValues) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x?.value]));
const without = (lines: string[], text: string, ...added: string[]) => [...lines.filter((l) => !l.startsWith(`${text} `)), ...added];

describe("reading a game's display", () => {
  it("takes the rider's values on Rouvy, not the average or the route figures", () => {
    const read = readDisplay("rouvy", tokens(...ROUVY));
    expect(plain(read)).toEqual({ distanceKm: 8.45, speedKmh: 19.7, powerW: 217, hr: 140, cadence: 80 });
    expect(read.distanceKm?.decimals).toBe(2);
  });

  it("takes the values located on MyWhoosh, not the words around them (icons, workout targets, average)", () => {
    expect(plain(readDisplay("mywhoosh", tokens(...MYWHOOSH)))).toEqual({ distanceKm: 0.4, speedKmh: 23, powerW: 55, hr: 106, cadence: 32 });
  });

  it("reads a number glued to its unit", () => {
    expect(readDisplay("rouvy", tokens(...without(without(ROUVY, "217"), "W", "217W 0.99 80,746 78x76"))).powerW?.value).toBe(217);
  });

  it("reads Rouvy with the units of other languages, and a decimal comma", () => {
    for (const [speed, hr, cadence] of [["KM/H", "BPM", "TR/MIN"], ["km/h", "bpm", "U/min"], ["KM/H", "PPM", "RPM"], ["KM/U", "BPM", "OMW/MIN"], ["KM/H", "UD/MIN", "OBR/MIN"]]) {
      const words = ROUVY.map((l) => l.replace(/^KM\/H/, speed!).replace(/^BPM/, hr!).replace(/^RPM/, cadence!).replace(/^(\d+)\.(\d+) /, "$1,$2 "));
      expect(plain(readDisplay("rouvy", tokens(...words)))).toEqual({ distanceKm: 8.45, speedKmh: 19.7, powerW: 217, hr: 140, cadence: 80 });
    }
  });

  it("converts miles", () => {
    const miles = tokens(...MYWHOOSH.map((l) => l.replace(/^km\/h/, "mph").replace(/^km /, "mi "))).map((t) => (t.field === "speedKmh" ? { ...t, unit: "mph" } : t.unit ? { ...t, unit: "mi" } : t));
    const read = readDisplay("mywhoosh", miles);
    expect(read.speedKmh?.value).toBeCloseTo(37.01, 1);
    expect(read.distanceKm?.value).toBeCloseTo(0.644, 2);
  });

  it("leaves out a number read badly, malformed, or cut in two", () => {
    expect(readDisplay("mywhoosh", tokens(...without(MYWHOOSH, "0.4", "20.4 0.74 492,175 31x31 distanceKm"))).distanceKm).toBeUndefined();
    expect(readDisplay("mywhoosh", tokens(...without(MYWHOOSH, "0.4", "2.0.4 0.99 492,175 31x31 distanceKm"))).distanceKm).toBeUndefined();
    expect(readDisplay("rouvy", tokens(...without(ROUVY, "217", "2 1.00 79,748 20x73", "17 1.00 104,748 34x73 cut"))).powerW).toBeUndefined();
  });

  it("leaves out a number the reader split in two, and takes a round letter for a zero", () => {
    const speed = (...added: string[]) => readDisplay("rouvy", tokens(...without(ROUVY, "19.7", ...added))).speedKmh?.value;
    expect(speed("6 1.00 42,909 12x35", ".7 1.00 56,909 18x35")).toBeUndefined();
    expect(speed("1 1.00 42,909 10x35", "9.7 1.00 54,909 22x35")).toBeUndefined();
    const coasting = readDisplay("rouvy", tokens(...without(without(ROUVY, "80"), "217", "O 0.99 195,909 19x33", "O 0.99 110,748 25x73")));
    expect(coasting).toMatchObject({ cadence: { value: 0 }, powerW: { value: 0 } });
  });

  it("leaves MyWhoosh's speed or distance out when its two readings differ", () => {
    expect(readDisplay("mywhoosh", tokens(...without(MYWHOOSH, "23", "23 0.99 369,174 14x32", "28 0.99 366,174 47x32 speedKmh"))).speedKmh).toBeUndefined();
    // Only the end of "21.1" was located.
    expect(readDisplay("mywhoosh", tokens(...without(MYWHOOSH, "0.4", "21.1 0.99 500,175 26x31", "1 0.99 518,175 10x31 distanceKm"))).distanceKm).toBeUndefined();
  });

  it("never takes MyWhoosh's average speed for the speed", () => {
    expect(readDisplay("mywhoosh", tokens("0.0 1.00 380,174 30x30", "km/h 1.00 420,174 30x30", "(avg) 1.00 455,174 30x30"))).toEqual({});
  });
});

describe("locating the values of MyWhoosh", () => {
  /** The layout measured on the game: a white bar with an icon against each value, a dark strip under it. */
  function picture(options: { icons?: number; iconGap?: number; landscape?: number; distance?: [number, number][] } = {}) {
    const { icons = 3, iconGap = 4, landscape = 120, distance = [[290, 13], [311, 10], [323, 10], [342, 24]] } = options;
    const image: Bitmap = { width: 480, height: 120, data: new Uint8Array(480 * 120 * 4).fill(landscape), order: "rgba" };
    const fill = (x: number, y: number, w: number, h: number, level: number) => {
      for (let row = y; row < y + h; row++) image.data.fill(level, (row * 480 + x) * 4, (row * 480 + x + w) * 4);
    };
    fill(40, 30, 400, 50, 255);
    const digits = [70, 210, 330].slice(0, icons).map((x) => {
      fill(x, 42, 27, 27, 60);
      fill(x + 27 + iconGap, 42, 14, 27, 60);
      fill(x + 27 + iconGap + 16, 42, 14, 27, 60);
      return { from: x + 27 + iconGap, to: x + 27 + iconGap + 30 };
    });
    fill(110, 82, 270, 28, 50);
    for (const [x, w] of [[120, 14], [142, 10], [156, 34], [230, 40], ...distance] as const) fill(x, 89, w, 14, 255);
    return { image, digits };
  }
  const unit: Box = { x: 156, y: 83, w: 34, h: 26 };
  /** Holds the whole value and nothing of the icon that ends at `iconEnd`. */
  const holds = (box: Box | undefined, from: number, to: number, iconEnd: number) => {
    expect(box!.x).toBeGreaterThan(iconEnd);
    expect(box!.x).toBeLessThanOrEqual(from);
    expect(box!.x + box!.w).toBeGreaterThanOrEqual(to);
  };

  it("leaves the icon out of each value of the bar", () => {
    const { image, digits } = picture();
    const found = barValues(image, unit);
    [found.hr, found.powerW, found.cadence].forEach((box, i) => holds(box, digits[i]!.from, digits[i]!.to, digits[i]!.from - 4));
  });

  it("gives nothing for the bar when an icon touches its value, a value is missing or there is no bar", () => {
    expect(barValues(picture({ iconGap: 0 }).image, unit)).toEqual({});
    expect(barValues(picture({ icons: 2 }).image, unit)).toEqual({});
    expect(barValues({ ...picture().image, data: new Uint8Array(480 * 120 * 4).fill(120) }, unit)).toEqual({});
  });

  it("finds the speed with its unit and the distance, whatever the landscape", () => {
    for (const landscape of [20, 120, 240]) {
      const { image } = picture({ landscape });
      holds(speedText(image, unit), 142, 190, 134);
      holds(distanceText(image, unit, { x: 341, y: 83, w: 26, h: 26 }), 311, 333, 303);
    }
  });

  it("finds a distance stuck to its unit, and no wider than it", () => {
    holds(distanceText(picture({ distance: [[290, 13], [311, 10], [323, 10], [336, 24]] }).image, unit, { x: 333, y: 83, w: 28, h: 26 }), 311, 333, 303);
  });

  it("finds the whole distance in spite of the wide blanks around a 1", () => {
    // "21.1", then "11.1" with the point too pale to be seen.
    holds(distanceText(picture({ distance: [[290, 13], [311, 9], [323, 4], [329, 2], [336, 4], [350, 24]] }).image, unit, { x: 348, y: 83, w: 28, h: 26 }), 311, 340, 303);
    holds(distanceText(picture({ distance: [[290, 13], [313, 4], [323, 4], [336, 4], [350, 24]] }).image, unit, { x: 348, y: 83, w: 28, h: 26 }), 313, 340, 303);
  });

  it("finds the unit of the speed when the average power is glued to it", () => {
    const found = myWhooshSpeedUnit(tokens("23km/h70 0.99 369,174 64x32", "W(Avg) 0.98 440,174 36x32"));
    expect(found).toMatchObject({ text: "km/h" });
    expect(found!.x).toBeCloseTo(0.385, 3);
  });

  it("finds the unit of the speed when it has lost a letter, and nothing else in its place", () => {
    for (const [read, unit] of [["42km/", "km/"], ["km/", "km/"], ["44m/h", "m/h"], ["KM/U", "KM/U"], ["23mph", "mph"]])
      expect(myWhooshSpeedUnit(tokens(`${read} 0.64 383,174 29x32`, "237 0.90 420,174 18x32"))?.text).toBe(unit);
    for (const other of ["W/kg", "2.9/3.4", "km", "01:05"]) expect(myWhooshSpeedUnit(tokens(`${other} 1.00 383,174 29x32`))).toBeUndefined();
  });

  it("reads a lone round letter as a zero, and only a round one", () => {
    const characters = ["0", "O", "o", "1", "k"];
    const steps = (...all: number[][]) => decodeNumber(Float32Array.from(all.flat()), all.length, 6, characters);
    const zero = steps([0.9, 0, 0, 0, 0, 0.1], [0.1, 0.4, 0.3, 0.2, 0, 0]);
    expect(zero.text).toBe("0");
    expect(zero.score).toBeCloseTo(0.9, 5);
    expect(steps([0.1, 0, 0, 0, 0.9, 0], [1, 0, 0, 0, 0, 0], [0.1, 0, 0, 0, 0, 0.9]).text).toBe("1k");
    expect(steps([1, 0, 0, 0, 0, 0])).toEqual({ text: "", score: 0 });
  });
});

describe("following a display over time", () => {
  const v = (value: number, decimals = 0) => ({ value, decimals });
  const ride = (tracker: ScreenTracker, from: number, seconds: number, km: (s: number) => number, extra: DisplayValues = { speedKmh: v(36) }) => {
    let last;
    for (let s = 0; s < seconds; s++) last = tracker.add({ distanceKm: v(Number(km(s).toFixed(2)), 2), ...extra }, from + s * 1000);
    return last;
  };

  it("shows the zeros of a rider standing still, and no impossible heart rate", () => {
    const tracker = new ScreenTracker("mywhoosh");
    const still = { distanceKm: v(0), speedKmh: v(0), powerW: v(0), hr: v(0), cadence: v(0) };
    tracker.add(still, 0);
    expect(tracker.add(still, 1000)).toMatchObject({ distanceM: 0, speedKmh: 0, powerW: 0, hr: 0, cadence: 0 });
    tracker.add({ hr: v(12) }, 20_000);
    expect(tracker.add({ hr: v(12) }, 21_000)).toBeUndefined();
  });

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

  it("does not follow a misread digit that stays as long as the number", () => {
    const tracker = new ScreenTracker("mywhoosh");
    for (let s = 0; s < 5; s++) tracker.add({ distanceKm: v(24.8, 1), speedKmh: v(36) }, s * 1000);
    for (let s = 5; s < 14; s++) tracker.add({ distanceKm: v(248), speedKmh: v(36) }, s * 1000);
    expect(tracker.current(13_000)?.distanceM).toBeUndefined();
    expect(tracker.add({ distanceKm: v(24.9, 1), speedKmh: v(36) }, 14_000)?.distanceM).toBe(24_900);
  });

  it("comes back to the right distance when the first one was misread", () => {
    const tracker = new ScreenTracker("mywhoosh");
    for (let s = 0; s < 3; s++) tracker.add({ distanceKm: v(4.8, 1), speedKmh: v(36) }, s * 1000);
    expect(ride(tracker, 3000, 20, (s) => 24.8 + s * 0.01)?.distanceM).toBe(24_990);
  });

  it("asks for a second reading after a long gap", () => {
    const tracker = new ScreenTracker("mywhoosh");
    ride(tracker, 0, 5, () => 8);
    expect(tracker.add({ distanceKm: v(18, 1) }, 3_600_000)).toBeUndefined();
    expect(tracker.add({ distanceKm: v(12, 1) }, 3_601_000)).toBeUndefined();
    expect(tracker.add({ distanceKm: v(12, 1) }, 3_602_000)?.distanceM).toBe(12_000);
  });

  it("waits before believing a power that lost a digit", () => {
    const tracker = new ScreenTracker("mywhoosh");
    for (let s = 0; s < 3; s++) tracker.add({ powerW: v(155) }, s * 1000);
    expect(tracker.add({ powerW: v(55) }, 3000)?.powerW).toBe(155);
    expect(tracker.add({ powerW: v(157) }, 4000)?.powerW).toBe(157);
    expect(tracker.add({ powerW: v(98) }, 5000)?.powerW).toBe(157);
    expect(tracker.add({ powerW: v(94) }, 6000)?.powerW).toBe(94);
  });

  it("waits before believing a speed that lost its decimal", () => {
    const tracker = new ScreenTracker("rouvy");
    for (let s = 0; s < 3; s++) tracker.add({ speedKmh: v(8.2, 1) }, s * 1000);
    expect(tracker.add({ speedKmh: v(8) }, 3000)?.speedKmh).toBe(8.2);
    expect(tracker.add({ speedKmh: v(8.4, 1) }, 4000)?.speedKmh).toBe(8.4);
  });

  it("does not take a zero that passes for a new ride", () => {
    const tracker = new ScreenTracker("mywhoosh");
    ride(tracker, 0, 5, () => 12);
    ride(tracker, 5000, 3, () => 0);
    expect(tracker.current(7000)?.rideStartMs).toBeUndefined();
    expect(ride(tracker, 8000, 6, () => 0)).toMatchObject({ distanceM: 0, rideStartMs: expect.any(Number) });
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

  it("judges a character on the step where it is the surest, not on the first one", () => {
    expect(line(20, ["1", 2], ["4", 5, 0.77], ["4", 6], ["9", 9, 0.95])[0]).toMatchObject({ text: "149", score: expect.closeTo(0.95, 5) });
    const steps = [[0, 1, 0], [0.23, 0, 0.77], [0, 0, 1]];
    expect(decodeNumber(Float32Array.from(steps.flat()), 3, 3, ["1", "4"])).toEqual({ text: "14", score: 1 });
  });

  it("is sure of a lone zero when it hesitates between round letters only", () => {
    const characters = ["0", "O", "1"];
    const score = (...step: number[]) => decodeText(Float32Array.from([...step, 1, 0, 0, 0]), 2, 4, characters)[0]?.score;
    expect(score(0, 0.55, 0.43, 0)).toBeCloseTo(0.98, 5);
    expect(score(0, 0.4, 0.55, 0)).toBeCloseTo(0.95, 5);
    expect(score(0, 0.55, 0, 0.43)).toBeCloseTo(0.55, 5);
    // In a word or a longer number, what stands beside it tells a zero from a letter.
    expect(decodeText(Float32Array.from([0, 0, 0, 1, 1, 0, 0, 0, 0, 0.55, 0.43, 0]), 3, 4, characters)).toMatchObject([{ text: "10", score: expect.closeTo(0.55, 5) }]);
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

  it("sees the foot of a 1, which fills most of the blank before the next digit", () => {
    // "16" in white on black, in a box 40 pixels high: a stem with its foot, then a wide digit.
    const data = new Uint8Array(44 * 40 * 4);
    const fill = (x: number, y: number, w: number, h: number) => {
      for (let row = y; row < y + h; row++) data.fill(255, (row * 44 + x) * 4, (row * 44 + x + w) * 4);
    };
    fill(10, 9, 5, 23);
    fill(4, 31, 17, 1);
    for (const x of [27, 35]) fill(x, 9, 5, 23);
    expect(wideBlanks({ data, width: 44, height: 40, order: "rgba" }, { x: 0, y: 0, w: 44, h: 40 })).toEqual([]);
  });

  it("keeps the size of the text on a wide window", async () => {
    const width = async (w: number, h: number) => {
      let seen: number[] = [];
      const none = async (input: { dims: readonly number[] }) => {
        seen = [...input.dims];
        return { data: new Float32Array(input.dims[2]! * input.dims[3]!), dims: [1, 1, input.dims[2]!, input.dims[3]!] };
      };
      await readPicture({ width: w, height: h, order: "rgba", data: new Uint8Array(w * h * 4) }, "rouvy", { detect: none, read: none });
      return seen.slice(2);
    };
    // The part captured of a 1920 x 1080 window, then of a 3840 x 1080 one: as high, twice as wide.
    const [h, w] = await width(1248, 410);
    expect(await width(2496, 410)).toEqual([h, w! * 2]);
    // Taller than 16:9, nothing changes.
    expect((await width(800, 350))[1]).toBe(w);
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
