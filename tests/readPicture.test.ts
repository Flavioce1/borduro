import { describe, expect, it, vi } from "vitest";
import { OCR_CHARACTERS } from "../src/screen/characters";
import type { Bitmap, Tensor, Token } from "../src/screen/ocr";
import { readPicture, type Models, type Output } from "../src/screen/read";

/** Reading one picture from end to end, with the two text models replaced by scripted ones. */

const WIDTH = 200;
const HEIGHT = 100;
const image: Bitmap = { width: WIDTH, height: HEIGHT, data: new Uint8Array(WIDTH * HEIGHT * 4), order: "rgba" };

/** The detector's map, one cell per pixel, with a word in each rectangle [x, y, w, h]. */
function detected(...words: [number, number, number, number][]): Output {
  const data = new Float32Array(WIDTH * HEIGHT);
  for (const [x, y, w, h] of words) for (let row = y; row < y + h; row++) data.fill(1, row * WIDTH + x, row * WIDTH + x + w);
  return { data, dims: [1, 1, HEIGHT, WIDTH] };
}

/** What the reader returns for `text`: a blank step after each character. */
function reads(text: string): Output {
  const classes = OCR_CHARACTERS.length + 2;
  const steps = text.length * 2;
  const data = new Float32Array(steps * classes);
  [...text].forEach((c, i) => {
    data[i * 2 * classes + OCR_CHARACTERS.indexOf(c) + 1] = 0.98;
    data[(i * 2 + 1) * classes] = 1;
  });
  return { data, dims: [1, steps, classes] };
}

function scripted(map: Output, ...texts: string[]) {
  const read = vi.fn(async (_input: Tensor) => reads(texts.shift() ?? ""));
  return { detect: async () => map, read } satisfies Models;
}

describe("reading a picture", () => {
  it("gives each word with its place in fractions of the picture", async () => {
    const models = scripted(detected([20, 10, 30, 12], [100, 60, 40, 12]), "217", "KM/H");
    const tokens = await readPicture(image, "rouvy", models);
    expect(tokens.map((t) => t.text)).toEqual(["217", "KM/H"]);
    expect(tokens[0]!.score).toBeCloseTo(0.98, 5);
    const [first, second] = tokens as [(typeof tokens)[0], (typeof tokens)[0]];
    // The box holds the word, in the left part of the picture and the upper one.
    expect(first.x).toBeLessThanOrEqual(0.12);
    expect(first.x + first.w).toBeGreaterThanOrEqual(0.2);
    expect(first.y + first.h).toBeLessThan(0.4);
    expect(second.x).toBeGreaterThan(0.4);
  });

  /** White strokes on a dark panel over snow, 24 pixels high: no higher than the box of its text. */
  function panel(...strokes: [number, number][]): Bitmap {
    const data = new Uint8Array(WIDTH * HEIGHT * 4).fill(230);
    const fill = (x: number, y: number, w: number, h: number, level: number) => {
      for (let row = y; row < y + h; row++) data.fill(level, (row * WIDTH + x) * 4, (row * WIDTH + x + w) * 4);
    };
    fill(10, 40, 180, 24, 40);
    for (const [x, w] of strokes) fill(x, 45, w, 14, 255);
    return { ...image, data };
  }

  it("reads the texts of a long line one by one: read whole, it loses letters", async () => {
    // "42km/h", a space, "0.4km".
    const drawn = panel([30, 8], [40, 8], [50, 26], [110, 8], [120, 2], [124, 8], [134, 18]);
    const models = scripted(detected([34, 46, 114, 12]), "42km/h", "0.4km");
    const tokens = await readPicture(drawn, "rouvy", models);
    expect(tokens.map((t) => t.text)).toEqual(["42km/h", "0.4km"]);
    const [speed, distance] = tokens as [Token, Token];
    expect((speed.x + speed.w) * WIDTH).toBeLessThan(95);
    expect(distance.x * WIDTH).toBeGreaterThan(95);
    expect(distance.x * WIDTH).toBeLessThanOrEqual(110);
  });

  it("does not take the place of a digit too pale to be seen for a space: the number is still known to be cut", async () => {
    // "2 7km" for "217km".
    const models = scripted(detected([64, 46, 52, 12]), "27km");
    const tokens = await readPicture(panel([60, 8], [80, 8], [92, 28]), "rouvy", models);
    expect(models.read).toHaveBeenCalledOnce();
    expect(tokens).toMatchObject([{ text: "2" }, { text: "7km", cut: true }]);
  });

  it("finds nothing on an empty screen, without calling the reader", async () => {
    const models = scripted(detected());
    expect(await readPicture(image, "rouvy", models)).toEqual([]);
    expect(models.read).not.toHaveBeenCalled();
  });

  it("does not look for MyWhoosh's values when its speed unit is not on screen", async () => {
    const models = scripted(detected([20, 10, 30, 12]), "MENU");
    expect((await readPicture(image, "mywhoosh", models)).map((t) => t.text)).toEqual(["MENU"]);
    expect(models.read).toHaveBeenCalledOnce();
  });

  it("stops after 40 words: a page of text is not a ride's display", async () => {
    const words = Array.from({ length: 60 }, (_, i): [number, number, number, number] => [(i % 10) * 20 + 4, Math.floor(i / 10) * 16 + 4, 5, 5]);
    const models = scripted(detected(...words));
    await readPicture(image, "rouvy", models);
    expect(models.read).toHaveBeenCalledTimes(40);
  });
});
