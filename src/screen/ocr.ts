/**
 * Pure part of the on-screen text reader: turns pixels into the tensors the two PP-OCRv5 models expect, and
 * their outputs back into words with a box. No model runs here, so every step can be tested on its own.
 * Text drawn by a game's display is always horizontal, so boxes are upright rectangles.
 */

export interface Bitmap {
  /** Four bytes a pixel. `bgra` is what Electron captures, `rgba` what a canvas gives. */
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
  order: "bgra" | "rgba";
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One piece of text without a space. The box is in fractions of the image, so it does not depend on the window size. */
export interface Token extends Box {
  text: string;
  /** Confidence of the least certain character, 0 to 1. */
  score: number;
  /** A digit stands before it on the line, too far to be sure they belong together and too close to be sure they do not. */
  cut?: boolean;
  /** Set when the value was located on the pixels rather than among the words: which one it is, and its unit. */
  field?: ValueField;
  unit?: string;
}

export type ValueField = "hr" | "powerW" | "cadence" | "distanceKm" | "speedKmh";

export interface Tensor {
  data: Float32Array;
  dims: [number, number, number, number];
}

const DET_MEAN = [0.485, 0.456, 0.406];
const DET_STD = [0.229, 0.224, 0.225];
const REC_HEIGHT = 48;
const REC_MIN_WIDTH = 48;
const REC_MAX_WIDTH = 960;

/** Bilinear crop and resize into planar BGR, the channel order both models were trained with. */
function sample(image: Bitmap, box: Box, outW: number, outH: number, mean: number[], std: number[]): Float32Array {
  const { data, width, height } = image;
  const out = new Float32Array(3 * outW * outH);
  const channels = image.order === "bgra" ? [0, 1, 2] : [2, 1, 0];
  const plane = outW * outH;
  const scaleX = box.w / outW;
  const scaleY = box.h / outH;
  for (let y = 0; y < outH; y++) {
    const sy = Math.min(height - 1, Math.max(0, box.y + (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < outW; x++) {
      const sx = Math.min(width - 1, Math.max(0, box.x + (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(width - 1, x0 + 1);
      const fx = sx - x0;
      const a = (y0 * width + x0) * 4;
      const b = (y0 * width + x1) * 4;
      const c = (y1 * width + x0) * 4;
      const d = (y1 * width + x1) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const k = channels[ch]!;
        const top = data[a + k]! * (1 - fx) + data[b + k]! * fx;
        const bottom = data[c + k]! * (1 - fx) + data[d + k]! * fx;
        out[ch * plane + y * outW + x] = ((top * (1 - fy) + bottom * fy) / 255 - mean[ch]!) / std[ch]!;
      }
    }
  }
  return out;
}

const multipleOf32 = (n: number) => Math.max(32, Math.round(n / 32) * 32);

/** Input of the text detector: a region of the image, its long side brought to `longSide`. */
export function detectorInput(image: Bitmap, region: Box, longSide = 960): Tensor {
  const ratio = longSide / Math.max(region.w, region.h);
  const w = multipleOf32(region.w * ratio);
  const h = multipleOf32(region.h * ratio);
  return { data: sample(image, region, w, h, DET_MEAN, DET_STD), dims: [1, 3, h, w] };
}

/**
 * Text boxes from the detector's probability map, in pixels of the image the region was cut from. The map marks a shrunken
 * core of each text, so each connected region is grown back, by the same rule as the model's reference code.
 */
export function boxesFromMap(map: Float32Array, mapW: number, mapH: number, region: Box): Box[] {
  const THRESHOLD = 0.3;
  const BOX_SCORE = 0.6;
  const UNCLIP = 1.5;
  const seen = new Uint8Array(mapW * mapH);
  const stack: number[] = [];
  const boxes: Box[] = [];
  for (let start = 0; start < map.length; start++) {
    if (seen[start] || map[start]! <= THRESHOLD) continue;
    let minX = mapW, maxX = 0, minY = mapH, maxY = 0, sum = 0, count = 0;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % mapW;
      const y = (i - x) / mapW;
      sum += map[i]!;
      count++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= mapW || ny >= mapH) continue;
          const n = ny * mapW + nx;
          if (!seen[n] && map[n]! > THRESHOLD) {
            seen[n] = 1;
            stack.push(n);
          }
        }
      }
    }
    const w = maxX - minX + 1;
    const h = maxY - minY + 1;
    if (w < 3 || h < 3 || sum / count < BOX_SCORE) continue;
    const grow = (w * h * UNCLIP) / (2 * (w + h));
    const sx = region.w / mapW;
    const sy = region.h / mapH;
    const left = Math.max(0, minX - grow);
    const top = Math.max(0, minY - grow);
    const right = Math.min(mapW, maxX + 1 + grow);
    const bottom = Math.min(mapH, maxY + 1 + grow);
    boxes.push({ x: region.x + left * sx, y: region.y + top * sy, w: (right - left) * sx, h: (bottom - top) * sy });
  }
  return boxes;
}

/** Input of the text reader for one box: 48 pixels high, as wide as the text needs. */
export function readerInput(image: Bitmap, box: Box): Tensor {
  const natural = Math.round((REC_HEIGHT * box.w) / box.h);
  const w = Math.min(REC_MAX_WIDTH, Math.max(REC_MIN_WIDTH, Math.ceil(natural / 8) * 8));
  return { data: sample(image, box, w, REC_HEIGHT, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]), dims: [1, 3, REC_HEIGHT, w] };
}

/** A digit this many steps from its neighbour may stand apart (a step is 8 pixels of a 48-pixel-high line). */
const WIDE_GAP = 5;
/** How much wider than the closest pair of digits of the line a gap must be to separate two things. */
const WIDE_GAP_RATIO = 1.3;
/** Same with no other pair of digits to compare with. */
const LONE_GAP = 6;
/** An icon is rarely read with confidence: below this, a digit a little further than the others stands apart too. */
const SURE = 0.85;

export interface TextPiece {
  text: string;
  score: number;
  cut?: boolean;
  /** Extent within the line, in fractions of its width. */
  from: number;
  to: number;
}

/** Empty stretch of a line of text, in fractions of its width. */
export interface Blank {
  from: number;
  to: number;
}

/** Below this, what stands before the value was an icon, not a digit of it. */
const NOT_A_DIGIT = 0.5;

/** A blank this wide, in fractions of the height of the box, may separate two things: most digits stand closer. */
const BLANK_WIDTH = 0.26;
/** A column whose contrast is under this share of the text's own holds no text. */
const BLANK_CONTRAST = 0.35;

/**
 * The blanks of a line of text at least this wide, measured on its pixels: what separates an icon from the value next to
 * it. The rows nearer to the edges of the box than `margin` are not looked at.
 */
export function wideBlanks(image: Bitmap, box: Box, width = BLANK_WIDTH, margin = 0.22): Blank[] {
  const x0 = Math.max(0, Math.floor(box.x));
  const x1 = Math.min(image.width, Math.ceil(box.x + box.w));
  const row = (share: number) => Math.min(image.height - 1, Math.max(0, Math.round(box.y + box.h * share)));
  const light = (x: number, y: number) => {
    const i = (y * image.width + x) * 4;
    return (image.data[i]! + 2 * image.data[i + 1]! + image.data[i + 2]!) / 4;
  };
  // Text covers less than half of its box: the middle level is what is behind it. The edges of the box do not say it,
  // the panel the text is written on may be no higher than the text.
  const levels: number[] = [];
  for (let y = row(0); y <= row(1); y++) for (let x = x0; x < x1; x++) levels.push(light(x, y));
  const behind = Float32Array.from(levels).sort()[levels.length >> 1] ?? 0;
  const [from, to] = [row(margin), row(1 - margin)];
  const contrast: number[] = [];
  for (let x = x0; x < x1; x++) {
    let ink = 0;
    for (let y = from; y <= to; y++) ink = Math.max(ink, Math.abs(light(x, y) - behind));
    contrast.push(ink);
  }
  const limit = BLANK_CONTRAST * ([...contrast].sort((a, b) => a - b)[Math.floor(contrast.length * 0.8)] ?? 0);
  const blanks: Blank[] = [];
  let start = 0;
  for (let i = 0; i <= contrast.length; i++) {
    if (i < contrast.length && contrast[i]! < limit) continue;
    if (i - start >= width * box.h) blanks.push({ from: start / contrast.length, to: i / contrast.length });
    start = i + 1;
  }
  return blanks;
}

/** Space between two texts of a line, in heights of its box: a digit too pale to be seen leaves less. */
const SPACE_WIDTH = 0.6;

/** The texts of a line, each in its own box: read whole, a long line loses letters. */
export function textsOf(image: Bitmap, box: Box): Box[] {
  // Clear of the foot of the letters, where the panel may already end.
  const spaces = wideBlanks(image, box, SPACE_WIDTH, 0.25).filter((b) => b.from > 0 && b.to < 1);
  const air = (SPACE_WIDTH / 4) * box.h;
  return [...spaces, undefined].map((space, i) => {
    const x = i > 0 ? box.x + spaces[i - 1]!.to * box.w - air : box.x;
    return { ...box, x, w: (space ? box.x + space.from * box.w + air : box.x + box.w) - x };
  });
}

/** Letters a lone zero is taken for: with no other digit beside it, nothing tells them apart but the context. */
const ZERO_LIKE = ["0", "O", "o", "D", "Q"];

/** Classes of the letters a lone zero is taken for. */
const roundClasses = (characters: readonly string[]) => ZERO_LIKE.map((c) => characters.indexOf(c) + 1).filter((c) => c > 0);

/**
 * Greedy CTC decoding: the best class at each step, repeats merged, blanks (class 0) dropped. The line is cut at
 * spaces, and at a digit standing apart from its neighbour: that is an icon next to a value (a heart, a bolt) read
 * as a digit, and glued to the value it would make a wrong number. When what stands apart really looks like a digit,
 * the rest is marked as cut: a "1" leaves a wide blank after it too.
 */
export function decodeText(output: Float32Array, steps: number, classes: number, characters: readonly string[], blanks: readonly Blank[] = []): TextPiece[] {
  const read: { character: string; score: number; round: number; step: number }[] = [];
  const zeroLike = roundClasses(characters);
  let previous = 0;
  for (let step = 0; step < steps; step++) {
    let best = 0;
    let value = -Infinity;
    for (let c = 0; c < classes; c++) {
      const v = output[step * classes + c]!;
      if (v > value) {
        value = v;
        best = c;
      }
    }
    const round = zeroLike.reduce((sum, c) => sum + output[step * classes + c]!, 0);
    const last = read.at(-1);
    // The class after the last character is the space.
    if (best !== 0 && best !== previous) read.push({ character: characters[best - 1] ?? " ", score: value, round, step });
    // A character may last two steps, the reader being sure of it on the second one only.
    else if (best !== 0) Object.assign(last!, { score: Math.max(last!.score, value), round: Math.max(last!.round, round) });
    previous = best;
  }
  const digit = (i: number) => /\d/.test(read[i]?.character ?? "");
  const gaps = read.flatMap((c, i) => (i > 0 && digit(i) && digit(i - 1) ? [c.step - read[i - 1]!.step] : []));
  const closest = Math.min(...gaps);

  const pieces: TextPiece[] = [];
  let current: { text: string; score: number; round: number; first: number; last: number; cut: boolean } | undefined;
  const close = () => {
    if (current) {
      const { text, score, round, first, last, cut } = current;
      // Alone, a zero shares its score with the letters as round as it is.
      pieces.push({ text, score: ZERO_LIKE.includes(text) ? round : score, from: Math.max(0, (first - 1) / steps), to: Math.min(1, (last + 2) / steps), ...(cut && { cut }) });
    }
    current = undefined;
  };
  read.forEach(({ character, score, round, step }, i) => {
    if (character === " ") return close();
    let cut = false;
    if (current && digit(i - 1)) {
      const { last } = current;
      const gap = step - last;
      const compared = digit(i) && gaps.length > 1;
      const unsure = compared && read[i - 1]!.score < SURE && gap > closest;
      const blank = blanks.some((b) => (b.from + b.to) / 2 > (last + 0.5) / steps && (b.from + b.to) / 2 < (step + 0.5) / steps);
      if (blank || unsure || gap >= (compared ? Math.max(WIDE_GAP, closest * WIDE_GAP_RATIO) : LONE_GAP)) {
        // No number starts with a zero and another digit: that zero was an icon too.
        cut = digit(i) && read[i - 1]!.score >= NOT_A_DIGIT && current.text !== "0";
        close();
      }
    }
    current = current
      ? { ...current, text: current.text + character, score: Math.min(current.score, score), last: step }
      : { text: character, score, round, first: step, last: step, cut };
  });
  close();
  return pieces;
}

/** Places the pieces of a line on the image, in fractions of it. */
export function toTokens(pieces: readonly TextPiece[], box: Box, image: { width: number; height: number }): Token[] {
  return pieces.map((p) => ({
    text: p.text,
    score: p.score,
    ...(p.cut && { cut: true }),
    x: (box.x + p.from * box.w) / image.width,
    y: box.y / image.height,
    w: ((p.to - p.from) * box.w) / image.width,
    h: box.h / image.height,
  }));
}

/** Same as `decodeText` for a box known to hold one number, with or without its unit: a round letter is a zero, nothing is cut, and the score is the number's. */
export function decodeNumber(output: Float32Array, steps: number, classes: number, characters: readonly string[]): { text: string; score: number } {
  const zero = characters.indexOf("0") + 1;
  const zeroLike = roundClasses(characters);
  const read: { character: string; score: number }[] = [];
  let previous = 0;
  for (let step = 0; step < steps; step++) {
    const at = (c: number) => output[step * classes + c]!;
    let best = 0;
    for (let c = 1; c < classes; c++) if (at(c) > at(best)) best = c;
    let value = at(best);
    const round = zeroLike.reduce((sum, c) => sum + at(c), 0);
    if (zeroLike.includes(best) || round > value) {
      best = zero;
      value = round;
    }
    if (best !== 0 && best !== previous) read.push({ character: characters[best - 1] ?? " ", score: value });
    else if (best !== 0) read.at(-1)!.score = Math.max(read.at(-1)!.score, value);
    previous = best;
  }
  const number = read.filter((c) => /[\d.,]/.test(c.character));
  return { text: read.map((c) => c.character).join("").trim(), score: read.length ? Math.min(1, ...number.map((c) => c.score)) : 0 };
}
