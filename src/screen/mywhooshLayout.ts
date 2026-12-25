import type { Bitmap, Box, ValueField } from "./ocr";

/**
 * MyWhoosh draws an icon right against each value: read together, the bolt and a "0" make "90". The icons always have
 * the same place, so the values are found on the pixels, icon left out, and each is then read alone. When the
 * layout is not exactly the one expected, nothing is given.
 */

interface Span {
  from: number;
  to: number;
}

/** The white bar is this high, in heights of the "km/h" box under it. */
const BAR_HEIGHT: [number, number] = [1.2, 3];
/** How far above "km/h" the bar may end, in the same unit: a workout's progress line can stand in between. */
const BAR_DISTANCE = 1.6;
/** Darkest channel of a pixel of the bar. */
const WHITE = 225;
/** Channel under which a pixel of the bar is an icon or a digit. */
const DARK = 190;
/** An icon is about as wide as high: its width, in heights of the bar. */
const BAR_ICON: [number, number] = [0.42, 0.72];
/** The icon of the distance stands this close to it at most, in heights of a digit: any other text is further. */
const ICON_GAP = 0.9;
/** Its width, in the same unit: a "1" or a point is narrower, several digits are wider. */
const ICON_WIDTH: [number, number] = [0.6, 1.35];

/** Height of a digit of the strip, in heights of the "km/h" box. */
const DIGIT_HEIGHT = 0.52;
/** Space left around a value for the text reader, in heights of its digits. */
const AIR = 0.35;

const within = (value: number, [min, max]: [number, number]) => value >= min && value <= max;

const channel = (image: Bitmap, x: number, y: number) => {
  const i = (y * image.width + x) * 4;
  return Math.min(image.data[i]!, image.data[i + 1]!, image.data[i + 2]!);
};

/** Stretches of consecutive positions that hold ink; those closer than `gap` are one. */
function spans(from: number, to: number, ink: (at: number) => boolean, gap = 1): Span[] {
  const found: Span[] = [];
  for (let at = from; at < to; at++) {
    if (!ink(at)) continue;
    const last = found.at(-1);
    if (last && at - last.to < gap) last.to = at + 1;
    else found.push({ from: at, to: at + 1 });
  }
  return found;
}

const some = (from: number, to: number, test: (at: number) => boolean) => {
  for (let at = from; at < to; at++) if (test(at)) return true;
  return false;
};

/** The longest run of white pixels of a row. */
function whiteRun(image: Bitmap, y: number): Span {
  let best: Span = { from: 0, to: 0 };
  let from = 0;
  for (let x = 0; x <= image.width; x++) {
    if (x < image.width && channel(image, x, y) >= WHITE) continue;
    if (x - from > best.to - best.from) best = { from, to: x };
    from = x + 1;
  }
  return best;
}

/** The white bar over the "km/h" text: its rows, and the columns white on both its first and last row. */
function whiteBar(image: Bitmap, unit: Box): { rows: Span; columns: Span } | undefined {
  const wide = unit.h * 6;
  const lowest = Math.min(image.height - 1, Math.round(unit.y + unit.h * 0.5));
  let bottom = lowest;
  let last = whiteRun(image, bottom);
  while (last.to - last.from < wide) {
    if (--bottom < Math.max(0, unit.y - unit.h * BAR_DISTANCE)) return undefined;
    last = whiteRun(image, bottom);
  }
  // Icons and digits cut the rows of the middle: the bar goes on as long as its left edge is white.
  const edge = (y: number) => {
    let white = 0;
    for (let x = last.from; x < last.to; x++) if (channel(image, x, y) >= WHITE) white++;
    return white > (last.to - last.from) * 0.4;
  };
  let top = bottom;
  while (top > 0 && edge(top - 1)) top--;
  const first = whiteRun(image, Math.min(bottom, top + 1));
  const columns = { from: Math.max(first.from, last.from), to: Math.min(first.to, last.to) };
  if (!within(bottom + 1 - top, [unit.h * BAR_HEIGHT[0], unit.h * BAR_HEIGHT[1]]) || columns.to - columns.from < wide) return undefined;
  return { rows: { from: top, to: bottom + 1 }, columns };
}

/** The box the text reader expects around a text: a little air on each side, never reaching the icon at its left. */
function around(text: Span, rows: Span, leftOf: number): Box {
  const air = (rows.to - rows.from) * AIR;
  const x = Math.max(leftOf + 1, text.from - air);
  return { x, y: rows.from - air, w: text.to + air - x, h: rows.to - rows.from + 2 * air };
}

/** Heart rate, power and cadence, from left to right in the white bar. */
export function barValues(image: Bitmap, speedUnit: Box): Partial<Record<ValueField, Box>> {
  const bar = whiteBar(image, speedUnit);
  if (!bar) return {};
  const { rows, columns } = bar;
  const height = rows.to - rows.from;
  const dark = (x: number, y: number) => channel(image, x, y) < DARK;
  // The first and last rows of the bar are blurred with what is behind it.
  const inside: Span = { from: rows.from + Math.ceil(height * 0.06), to: rows.to - Math.ceil(height * 0.06) };
  const ink = spans(columns.from, columns.to, (x) => some(inside.from, inside.to, (y) => dark(x, y)));
  const groups: Span[][] = [];
  for (const span of ink) {
    const group = groups.at(-1);
    if (group && span.from - group.at(-1)!.to < height * 0.3) group.push(span);
    else groups.push([span]);
  }
  if (groups.length !== 3) return {};
  const values: Partial<Record<ValueField, Box>> = {};
  (["hr", "powerW", "cadence"] as const).forEach((field, i) => {
    const [icon, ...digits] = groups[i]!;
    if (!icon || digits.length === 0 || !within((icon.to - icon.from) / height, BAR_ICON)) return;
    const text = { from: digits[0]!.from, to: digits.at(-1)!.to };
    const lines = spans(inside.from, inside.to, (y) => some(text.from, text.to, (x) => dark(x, y)), height);
    values[field] = around(text, lines[0]!, icon.to);
  });
  return values;
}

/** What is written on the dark strip under the bar between two columns: runs of text with a clear space between them. */
function stripText(image: Bitmap, speedUnit: Box, from: number, to: number) {
  const middle = speedUnit.y + speedUnit.h / 2;
  const near: Span = { from: Math.max(0, Math.round(middle - speedUnit.h * 0.4)), to: Math.min(image.height, Math.round(middle + speedUnit.h * 0.4)) };
  const [left, right] = [Math.max(0, Math.round(from)), Math.min(image.width, Math.round(to))];
  // The strip lets the landscape through: white text is what stands out from most of it.
  const behind: number[] = [];
  for (let y = near.from; y < near.to; y++) for (let x = left; x < right; x++) behind.push(channel(image, x, y));
  const level = behind.sort((a, b) => a - b)[behind.length >> 1] ?? 255;
  // A decimal point is so small that it is never fully white.
  const limit = level + (255 - level) * 0.4;
  const light = (x: number, y: number) => channel(image, x, y) > limit;
  const digitHeight = speedUnit.h * DIGIT_HEIGHT;
  const texts = spans(left, right, (x) => some(near.from, near.to, (y) => light(x, y)), Math.max(2, digitHeight * 0.3));
  const box = (text: Span, leftOf: number): Box => {
    const lines = spans(near.from, near.to, (y) => some(text.from, text.to, (x) => light(x, y)), speedUnit.h);
    return around(text, lines[0]!, leftOf);
  };
  return { texts, box, left, digitHeight };
}

/** The speed with its unit: the space between the two is too thin to tell them apart, the one after the icon is not. */
export function speedText(image: Bitmap, speedUnit: Box): Box | undefined {
  const middle = speedUnit.x + speedUnit.w / 2;
  const { texts, box, left } = stripText(image, speedUnit, speedUnit.x - speedUnit.h * 2.6, speedUnit.x + speedUnit.w + speedUnit.h * 0.5);
  const i = texts.findIndex((t) => t.from <= middle && t.to >= middle);
  const text = texts[i];
  return text && text.from > left ? box(text, texts[i - 1]?.to ?? left) : undefined;
}

/** The distance: the number between its icon and its unit, with the unit when they are too close to be told apart. */
export function distanceText(image: Bitmap, speedUnit: Box, distanceUnit: Box): Box | undefined {
  const { texts, box, digitHeight } = stripText(image, speedUnit, speedUnit.x + speedUnit.w, distanceUnit.x + distanceUnit.w);
  // Its middle does not say it: "0.4km" may be one text, half of it unit.
  const last = texts.findLastIndex((t) => t.from < distanceUnit.x - digitHeight / 4);
  const beside = (i: number) => i > 0 && texts[i]!.from - texts[i - 1]!.to < ICON_GAP * digitHeight;
  const icon = (i: number) => beside(i + 1) && within((texts[i]!.to - texts[i]!.from) / digitHeight, ICON_WIDTH);
  // A "1" has blanks around it as wide as the one after the icon: from the unit leftwards, the number goes on until a
  // text that has the shape of the icon, with no other beside it. Failing that, the icon is the last text but one.
  let first = last;
  while (beside(first) && !(icon(first - 1) && !icon(first - 2))) first--;
  if (!icon(first - 1)) first = last;
  // Nothing that close: the icon was taken for the start of the number ("2.0" for "0").
  return beside(first) ? box({ from: texts[first]!.from, to: texts[last]!.to }, texts[first - 1]!.to) : undefined;
}
