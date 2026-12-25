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
/** Rouvy's label is tiny and loses letters in a small window; "mph" has no slash, so nothing else looks like it. */
const ROUVY_SPEED_LABEL = /^(k?m?\/h|kmh|mph|km\/u)$/i;
/** Beats and turns a minute as cyclists' displays abbreviate them, each for one of the two only: en, fr, de, es, it, nl, pl, cs. */
const HEART_RATE_LABEL = /^(bpm|ppm|lpm|ud\/min|tep\/min)$/i;
const CADENCE_LABEL = /^(rpm|tr\/min|u\/min|giri\/min|omw\/min|obr\/min|ot\/min)$/i;
export const DISTANCE_UNIT = /^(km|mi)$/i;
/** MyWhoosh's speed unit, with what is glued around it. All its values hang on this one word: a lost letter leaves it certain. */
const MYWHOOSH_SPEED_UNIT = /(.*?)(km\/[hu]?|m\/h|kmh|kph|mph)(.*)/i;
/** "km/h (avg)": what follows says it is not the current speed. */
const LEADING_AVERAGE = /^[hu]?\W*(avg|max|moy|med|prom|gem|śr|sr|ø)/i;

const cx = (t: Token) => t.x + t.w / 2;
const cy = (t: Token) => t.y + t.h / 2;
const right = (t: Token) => t.x + t.w;

function parseNumber(read: string): Value | undefined {
  // No number starts with a zero and another digit: that zero is a round icon left of the value.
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

/** Is the token only a piece of a number the reader split ("6" and ".7", "47" and "1")? */
function isPiece(tokens: readonly Token[], t: Token): boolean {
  const [before, after] = [neighbour(tokens, t, -1), neighbour(tokens, t, 1)];
  return (after !== undefined && /^[.,\d]/.test(after.text) && after.x - right(t) < t.h * 0.5)
    || (before !== undefined && /[.,\d]$/.test(before.text) && t.x - right(before) < t.h * 0.5);
}

/** A number followed by its unit on the same line. */
function beforeUnit(tokens: readonly Token[], unit: Token): Value | undefined {
  const number = neighbour(tokens, unit, -1);
  if (!number || unit.x - right(number) > number.h * 0.8 || isPiece(tokens, number)) return undefined;
  const v = valueOf(number);
  return v && toMetric(v, unit.text);
}

/** Rouvy: big numbers at the bottom left with the unit below each, power above them, distance at the bottom centre. */
function readRouvy(words: readonly Token[]): DisplayValues {
  // A lone zero reads as a round letter as well; what is around it says that a number is expected there.
  const tokens = words.map((t) => (/^[OoQD]$/.test(t.text) ? { ...t, text: "0" } : t));
  const above = (label: Token): Token | undefined =>
    tokens
      .filter((t) => /^\d/.test(t.text) && Math.abs(cx(t) - cx(label)) < 0.03 && cy(label) > cy(t) && cy(label) - cy(t) < 0.075)
      .sort((a, b) => Math.abs(cx(a) - cx(label)) - Math.abs(cx(b) - cx(label)))[0];
  const labelled = (label: RegExp): Value | undefined => {
    const found = tokens.filter((t) => label.test(t.text) && t.x < 0.3 && above(t));
    const [only] = found;
    if (!only || found.length > 1) return undefined;
    const number = above(only)!;
    const v = isPiece(tokens, number) ? undefined : valueOf(number);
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
  const hr = labelled(HEART_RATE_LABEL);
  const cadence = labelled(CADENCE_LABEL);
  return {
    ...(distance && { distanceKm: distance }),
    ...(speed && { speedKmh: speed }),
    ...(clearPower && { powerW: clearPower }),
    ...(hr && { hr }),
    ...(cadence && { cadence }),
  };
}

/**
 * The text under MyWhoosh's white bar that all its values are located from: the unit of the rider's speed, at the top
 * centre. What stands beside it ("23km/h70") is left out of its box.
 */
export function myWhooshSpeedUnit(words: readonly Token[]): Token | undefined {
  for (const token of words) {
    const m = MYWHOOSH_SPEED_UNIT.exec(token.text);
    if (!m) continue;
    const [, before, text, after] = m as unknown as [string, string, string, string];
    const letter = token.w / token.text.length;
    const unit: Token = { ...token, text, x: token.x + before.length * letter, w: text.length * letter };
    if (LEADING_AVERAGE.test(after || (neighbour(words, token, 1)?.text ?? ""))) continue;
    if (unit.y < 0.27 && cx(unit) > 0.3 && cx(unit) < 0.7) return unit;
  }
  return undefined;
}

/** The number read as a word of its own just before a unit, clear of the icon at its left. */
function wordBefore(words: readonly Token[], unit: Token | undefined): Value | undefined {
  // A unit glued to something before it hides part of the number.
  if (!unit || !words.some((t) => t.x === unit.x && t.y === unit.y)) return undefined;
  const number = neighbour(words.filter((t) => t.x < unit.x), unit, -1);
  if (!number || unit.x - right(number) > number.h * 0.8) return undefined;
  const v = valueOf(number);
  return v && toMetric(v, unit.text);
}

/**
 * MyWhoosh: heart rate, power and cadence in a white bar, speed and distance under it. An icon touches each value, so
 * they are located on the pixels (see mywhooshLayout.ts) and come already named.
 */
function readMyWhoosh(tokens: readonly Token[]): DisplayValues {
  const values: DisplayValues = {};
  const words = unglue(tokens.filter((t) => !t.field));
  const speed = wordBefore(words, myWhooshSpeedUnit(words));
  if (speed) values.speedKmh = speed;
  for (const token of tokens) {
    const v = token.field && valueOf(token);
    if (!v) continue;
    if (token.field === "speedKmh" || token.field === "distanceKm") {
      // Read twice, two ways: when the two differ, neither is sure.
      const located = toMetric(v, token.unit ?? "km");
      const word = token.field === "speedKmh" ? speed : wordBefore(words, words.find((t) => DISTANCE_UNIT.test(t.text) && sameLine(t, token)));
      if (word && word.value !== located.value) delete values[token.field];
      else values[token.field] = located;
    } else if (token.field && v.decimals === 0) values[token.field] = v;
  }
  return values;
}

export function readDisplay(game: ScreenGame, words: readonly Token[]): DisplayValues {
  return game === "rouvy" ? readRouvy(unglue(words)) : readMyWhoosh(words);
}
