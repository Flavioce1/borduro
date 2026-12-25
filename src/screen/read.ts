import { OCR_CHARACTERS } from "./characters";
import { DISTANCE_UNIT, HUD_REGION, myWhooshSpeedUnit, type ScreenGame } from "./display";
import { barValues, distanceText, speedText } from "./mywhooshLayout";
import { boxesFromMap, decodeNumber, decodeText, detectorInput, readerInput, textsOf, toTokens, wideBlanks, type Bitmap, type Box, type Tensor, type Token, type ValueField } from "./ocr";

/** Reads one picture of a game's display: words first, then the values that need a closer look. */

export interface Output {
  data: Float32Array;
  dims: readonly number[];
}

export interface Models {
  detect: (input: Tensor) => Promise<Output>;
  read: (input: Tensor) => Promise<Output>;
}

/** More text than any display holds: the picture is something else (a menu, a map), not worth the time. */
const MAX_BOXES = 40;

/** Width of the picture given to the detector, for a 16:9 window. */
const DETECTOR_WIDTH = 960;

/** On a wider window the same width would shrink the text: it grows with it, up to a 32:9 screen. */
function detectorWidth(image: Bitmap, game: ScreenGame): number {
  const { w, h } = HUD_REGION[game];
  const wider = image.width / image.height / ((16 * w) / (9 * h));
  return Math.round(DETECTOR_WIDTH * Math.min(2, Math.max(1, wider)));
}

export async function readPicture(image: Bitmap, game: ScreenGame, models: Models): Promise<Token[]> {
  const whole = { x: 0, y: 0, w: image.width, h: image.height };
  const map = await models.detect(detectorInput(image, whole, detectorWidth(image, game)));
  const boxes = boxesFromMap(map.data, map.dims[3]!, map.dims[2]!, whole).slice(0, MAX_BOXES);
  const tokens: Token[] = [];
  for (const box of boxes.flatMap((b) => textsOf(image, b))) tokens.push(...(await readLine(image, box, models)));
  if (game === "mywhoosh") tokens.push(...(await readMyWhooshValues(image, tokens, models)));
  return tokens;
}

async function readLine(image: Bitmap, box: Box, models: Models): Promise<Token[]> {
  const { data, dims } = await models.read(readerInput(image, box));
  return toTokens(decodeText(data, dims[1]!, dims[2]!, OCR_CHARACTERS, wideBlanks(image, box)), box, image);
}

async function readMyWhooshValues(image: Bitmap, words: readonly Token[], models: Models): Promise<Token[]> {
  const pixels = (t: Token): Box => ({ x: t.x * image.width, y: t.y * image.height, w: t.w * image.width, h: t.h * image.height });
  // Places are known in fractions of the whole window.
  const { x, y, w, h } = HUD_REGION.mywhoosh;
  const found = myWhooshSpeedUnit(words.map((t) => ({ ...t, x: x + t.x * w, y: y + t.y * h, w: t.w * w, h: t.h * h })));
  if (!found) return [];
  const speedUnit: Box = { x: ((found.x - x) / w) * image.width, y: ((found.y - y) / h) * image.height, w: (found.w / w) * image.width, h: (found.h / h) * image.height };

  const read = async (field: ValueField, box: Box, unit?: string): Promise<Token> => {
    const { data, dims } = await models.read(readerInput(image, box));
    const { text, score } = decodeNumber(data, dims[1]!, dims[2]!, OCR_CHARACTERS);
    return { text, score, field, ...(unit && { unit }), x: box.x / image.width, y: box.y / image.height, w: box.w / image.width, h: box.h / image.height };
  };
  const values: Token[] = [];
  /** A number that may come with its unit: left out when it reads as anything else. */
  const readWithUnit = async (field: ValueField, box: Box | undefined, unit: string) => {
    const token = box && (await read(field, box, unit));
    const [, number] = /^([\d.,]+) *(?:km\/?[hu]?|m\/h|kph|mph|mi)?$/i.exec(token?.text ?? "") ?? [];
    if (token && number) values.push({ ...token, text: number });
  };
  await readWithUnit("speedKmh", speedText(image, speedUnit), found.text);
  for (const [field, box] of Object.entries(barValues(image, speedUnit)) as [ValueField, Box][]) values.push(await read(field, box));

  // The detector often misses "0 km" over a busy landscape: its line is then read again, from the speed on.
  const from = speedUnit.x + speedUnit.w;
  const line: Box = { x: from, y: speedUnit.y + speedUnit.h * 0.1, w: Math.min(image.width - from, speedUnit.h * 11), h: speedUnit.h * 0.8 };
  const onLine = (t: Token) => {
    const box = pixels(t);
    return DISTANCE_UNIT.test(t.text) && t.score > 0.8 && box.x > from && Math.abs(box.y + box.h / 2 - speedUnit.y - speedUnit.h / 2) < speedUnit.h / 2;
  };
  const unit = words.find(onLine) ?? (line.w > line.h ? (await readLine(image, line, models)).find(onLine) : undefined);
  if (unit) await readWithUnit("distanceKm", distanceText(image, speedUnit, pixels(unit)), unit.text);
  return values;
}
