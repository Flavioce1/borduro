import type { Token } from "./ocr";

/**
 * Finds the rider's own values among the words read on a game's display. Each game has its own layout, known from
 * its public screenshots: a value is only taken where that layout puts it, next to its unit, and is left out as
 * soon as something about it is unclear. Averages, maxima, workout targets and other riders' figures are not taken.
 */

/** Games whose display Borduro can read. Zwift is followed through its own files instead (see zwift.ts). */
export type ScreenGame = "rouvy" | "mywhoosh";

export interface Value {
  value: number;
  /** Decimals the game shows, to show the same number. */
  decimals: number;
}

export interface DisplayValues {
  distanceKm?: Value;
  speedKmh?: Value;
  powerW?: Value;
  hr?: Value;
  cadence?: Value;
}

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Part of the game's window that holds the values, in fractions of it: nothing else is captured. */
export const HUD_REGION: Record<ScreenGame, Region> = {
  rouvy: { x: 0, y: 0.62, w: 0.65, h: 0.38 },
  mywhoosh: { x: 0.25, y: 0, w: 0.5, h: 0.27 },
};

/** A number read with less certainty than this is not used. */
const MIN_SCORE = 0.85;
const KM_PER_MILE = 1.609344;

const NUMBER = /^\d{1,4}(?:[.,]\d{1,2})?$/;
const SPEED_UNIT = /^(km\/?h|kph|mph)$/i;
/** Rouvy's label is tiny and loses letters in a small window; "mph" has no slash, so nothing else looks like it. */
const ROUVY_SPEED_LABEL = /^(k?m?\/h|kmh|mph)$/i;
const DISTANCE_UNIT = /^(km|mi)$/i;
const AVERAGE = /avg|max|moy/i;

const cx = (t: Token) => t.x + t.w / 2;
const cy = (t: Token) => t.y + t.h / 2;
const right = (t: Token) => t.x + t.w;

function parseNumber(read: string): Value | undefined {
  // No number starts with a zero and another digit: that zero is the round icon left of the value.
  const text = read.replace(/^0(?=\d)/, "");
  if (!NUMBER.test(text)) return undefined;
  const fraction = text.split(/[.,]/)[1] ?? "";
  return { value: Number(text.replace(",", ".")), decimals: fraction.length };
}

const toMetric = (v: Value, unit: string): Value => (/^m(ph|i)$/i.test(unit) ? { value: v.value * KM_PER_MILE, decimals: v.decimals } : v);

/** Separates a number from the unit glued to it: "217W" becomes "217" and "W". */
function unglue(tokens: readonly Token[]): Token[] {
  return tokens.flatMap((t) => {
    const m = /^(\d+(?:[.,]\d+)?)([a-z][a-z/]*)$/i.exec(t.text);
    if (!m) return [t];
    const [, number, unit] = m as unknown as [string, string, string];
    const cut = t.w * (number.length / t.text.length);
    return [
      { ...t, text: number, w: cut },
      { ...t, text: unit, x: t.x + cut, w: t.w - cut },
    ];
  });
}

const sameLine = (a: Token, b: Token) => Math.abs(cy(a) - cy(b)) < Math.min(a.h, b.h) / 2;

/** The nearest token on the same line to the left (-1) or right (+1). */
function neighbour(tokens: readonly Token[], of: Token, side: -1 | 1): Token | undefined {
  return tokens
    .filter((t) => t !== of && sameLine(t, of) && (cx(t) - cx(of)) * side > 0)
    .sort((a, b) => (cx(a) - cx(b)) * side)[0];
}

/** The value of a number token, unless it was read badly or may be the end of a longer number ("5 5" for 55). */
const valueOf = (t: Token | undefined): Value | undefined => (!t || t.score < MIN_SCORE || t.cut ? undefined : parseNumber(t.text));

/** A number followed by its unit on the same line. */
function beforeUnit(tokens: readonly Token[], unit: Token): Value | undefined {
  const number = neighbour(tokens, unit, -1);
  if (!number || unit.x - right(number) > number.h * 0.8) return undefined;
  const v = valueOf(number);
  return v && toMetric(v, unit.text);
}

/** Rouvy: big numbers at the bottom left with the unit below each, power above them, distance at the bottom centre. */
function readRouvy(tokens: readonly Token[]): DisplayValues {
  const above = (label: Token): Token | undefined =>
    tokens
      .filter((t) => /^\d/.test(t.text) && Math.abs(cx(t) - cx(label)) < 0.03 && cy(label) > cy(t) && cy(label) - cy(t) < 0.075)
      .sort((a, b) => Math.abs(cx(a) - cx(label)) - Math.abs(cx(b) - cx(label)))[0];
  const labelled = (label: RegExp): Value | undefined => {
    const found = tokens.filter((t) => label.test(t.text) && t.x < 0.3 && above(t));
    const [only] = found;
    if (!only || found.length > 1) return undefined;
    const v = valueOf(above(only));
    return v && toMetric(v, only.text);
  };
  // The current power is by far the tallest text of the corner; workout targets and the average are small.
  const watts = tokens
    .filter((t) => /^w$/i.test(t.text) && t.x < 0.3)
    .map((unit) => ({ unit, number: neighbour(tokens, unit, -1) }))
    .filter((w) => w.number && parseNumber(w.number.text))
    .sort((a, b) => b.unit.h - a.unit.h);
  const [power, second] = watts;
  const clearPower = power && (!second || power.unit.h > second.unit.h * 1.3) ? beforeUnit(tokens, power.unit) : undefined;
  // "8.45 km → 14.52 km": the first is the rider's. Both must be seen, or the second could pass for the first. See
  // the tracker for which way it counts.
  const distances = tokens.filter((t) => DISTANCE_UNIT.test(t.text) && t.x > 0.25 && t.y > 0.8).sort((a, b) => a.x - b.x);
  const distance = distances.length === 2 ? beforeUnit(tokens, distances[0]!) : undefined;
  const speed = labelled(ROUVY_SPEED_LABEL);
  const hr = labelled(/^bpm$/i);
  const cadence = labelled(/^(rpm|tr\/min)$/i);
  return {
    ...(distance && { distanceKm: distance }),
    ...(speed && { speedKmh: speed }),
    ...(clearPower && { powerW: clearPower }),
    ...(hr && { hr }),
    ...(cadence && { cadence }),
  };
}

/** MyWhoosh: a clock at the top centre; below it heart rate, power and cadence without units; below, speed and distance. */
function readMyWhoosh(tokens: readonly Token[]): DisplayValues {
  const average = (unit: Token) => AVERAGE.test(neighbour(tokens, unit, 1)?.text ?? "") || AVERAGE.test(unit.text);
  const speedUnit = tokens.find((t) => SPEED_UNIT.test(t.text) && t.y < 0.27 && cx(t) > 0.3 && cx(t) < 0.7 && !average(t));
  if (!speedUnit) return {};
  const speed = beforeUnit(tokens, speedUnit);
  const distanceUnit = tokens.filter((t) => DISTANCE_UNIT.test(t.text) && sameLine(t, speedUnit) && t.x > speedUnit.x).sort((a, b) => a.x - b.x)[0];
  const distance = distanceUnit && beforeUnit(tokens, distanceUnit);

  const clock = tokens
    .filter((t) => /^\d{1,2}:\d\d(:\d\d)?$/.test(t.text) && t.y < speedUnit.y && Math.abs(cx(t) - 0.5) < 0.2)
    .sort((a, b) => a.y - b.y)[0];
  const slot = (from: number, to: number): Value | undefined => {
    if (!clock) return undefined;
    // An icon stands left of each value and may be read as a character: the value is the rightmost number.
    const numbers = tokens
      .filter((t) => cy(t) > cy(clock) + clock.h * 0.4 && cy(t) < cy(speedUnit) - speedUnit.h * 0.8 && /\d/.test(t.text))
      .filter((t) => cx(t) - cx(clock) >= from && cx(t) - cx(clock) < to)
      .sort((a, b) => cx(b) - cx(a));
    const v = valueOf(numbers[0]);
    return v && v.decimals === 0 ? v : undefined;
  };
  const hr = slot(-0.14, -0.045);
  const powerW = slot(-0.045, 0.035);
  const cadence = slot(0.035, 0.13);
  return {
    ...(distance && { distanceKm: distance }),
    ...(speed && { speedKmh: speed }),
    ...(powerW && { powerW }),
    ...(hr && { hr }),
    ...(cadence && { cadence }),
  };
}

export function readDisplay(game: ScreenGame, words: readonly Token[]): DisplayValues {
  const tokens = unglue(words);
  return game === "rouvy" ? readRouvy(tokens) : readMyWhoosh(tokens);
}
