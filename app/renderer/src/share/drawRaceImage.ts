import { niceTimeStep } from "../../../../src/live/trace";
import { t } from "../../../shared/i18n";
import { fmtClock, fmtInt } from "../format";
import type { Figure, RaceImage, Series } from "./raceImage";

/** Portrait 4:5, the tallest shape the usual feeds show whole, drawn at twice its size to stay sharp. */
export const IMAGE_WIDTH = 1080;
export const IMAGE_HEIGHT = 1350;
const SCALE = 2;
const MARGIN = 72;
const INNER = IMAGE_WIDTH - 2 * MARGIN;
/** The lean of the emblem's blades (--lean). */
const LEAN = Math.tan((24 * Math.PI) / 180);
/** A flat course must look flat: the relief never stretches less than this over its whole height, in metres. */
const MIN_RELIEF_M = 40;

type Ctx = CanvasRenderingContext2D;
type Token = (name: string) => string;

const FAMILY = '"Archivo Variable", Archivo, system-ui, sans-serif';

interface TextStyle {
  size: number;
  weight: number;
  stretch?: CanvasFontStretch;
  color: string;
  align?: CanvasTextAlign;
}

function setText(ctx: Ctx, { size, weight, stretch = "normal", color, align = "left" }: TextStyle): void {
  ctx.font = `${weight} ${size}px ${FAMILY}`;
  ctx.fontStretch = stretch;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
}

function text(ctx: Ctx, value: string, x: number, y: number, style: TextStyle): number {
  setText(ctx, style);
  ctx.fillText(value, x, y);
  return ctx.measureText(value).width;
}

/** The same color, fully transparent: "transparent" alone would fade through gray. */
const faded = (color: string) => `rgb(from ${color} r g b / 0)`;

/** Stops a line that cannot fit, whatever its size, with an ellipsis. */
function clipped(ctx: Ctx, line: string, width: number): string {
  if (ctx.measureText(line).width <= width) return line;
  let short = line;
  while (short.length > 1 && ctx.measureText(`${short}…`).width > width) short = short.slice(0, -1);
  return `${short.trimEnd()}…`;
}

/** The title on one line if it can be large, on two otherwise. */
function fitTitle(ctx: Ctx, title: string, color: string): { lines: string[]; style: TextStyle } {
  const style = (size: number): TextStyle => ({ size, weight: 720, stretch: "semi-expanded", color });
  for (let size = 104; size >= 76; size -= 4) {
    setText(ctx, style(size));
    if (ctx.measureText(title).width <= INNER) return { lines: [title], style: style(size) };
  }
  const words = title.split(/\s+/);
  for (let size = 88; ; size -= 4) {
    setText(ctx, style(size));
    const lines: string[] = [];
    for (const word of words) {
      const last = lines.at(-1);
      const joined = last === undefined ? word : `${last} ${word}`;
      if (last !== undefined && ctx.measureText(joined).width <= INNER) lines[lines.length - 1] = joined;
      else lines.push(word);
    }
    if (size > 48 && (lines.length > 2 || lines.some((line) => ctx.measureText(line).width > INNER))) continue;
    const second = lines.slice(1).join(" ");
    return { lines: [lines[0] ?? "", ...(second ? [second] : [])].map((line) => clipped(ctx, line, INNER)), style: style(size) };
  }
}

/** The stage of the app: its light falls along the lean of the blades. */
function drawStage(ctx: Ctx, token: Token): void {
  const ground = ctx.createLinearGradient(0, 0, 0, IMAGE_HEIGHT);
  ground.addColorStop(0, token("--stage-top"));
  ground.addColorStop(0.45, token("--stage-mid"));
  ground.addColorStop(1, token("--stage-bottom"));
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, IMAGE_WIDTH, IMAGE_HEIGHT);

  const light = ctx.createLinearGradient(0, 0, 0, 760);
  light.addColorStop(0, token("--stage-ink"));
  light.addColorStop(1, faded(token("--stage-ink")));
  ctx.save();
  ctx.fillStyle = light;
  for (const [x, width, alpha] of [[640, 130, 0.05], [815, 190, 0.075], [1060, 90, 0.045]] as const) {
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + width, 0);
    ctx.lineTo(x + width - 760 * LEAN, 760);
    ctx.lineTo(x - 760 * LEAN, 760);
    ctx.fill();
  }
  ctx.restore();
}

/** The three blades, as in BrandMark. */
function drawEmblem(ctx: Ctx, x: number, y: number, size: number, token: Token): void {
  const blades = [
    ["M110 770 470 770 545 645 185 645Z", token("--moss")],
    ["M210 570 650 570 725 445 285 445Z", token("--series")],
    ["M325 370 800 370 890 230 415 230Z", token("--gold")],
  ] as const;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 1024, size / 1024);
  for (const [path, color] of blades) {
    ctx.fillStyle = color;
    ctx.fill(new Path2D(path));
  }
  ctx.fillStyle = token("--lichen");
  ctx.beginPath();
  ctx.arc(835, 300, 28, 0, 2 * Math.PI);
  ctx.fill();
  ctx.restore();
}

/** Figures in columns, each as wide as a third of the image; the size follows the longest one. */
function drawFigures(ctx: Ctx, figures: readonly Figure[], y: number, largest: number, token: Token): void {
  const column = INNER / 3;
  const width = (size: number, { value, unit }: Figure) => {
    setText(ctx, { size, weight: 650, stretch: "condensed", color: "" });
    const valueWidth = ctx.measureText(value).width;
    if (!unit) return valueWidth;
    setText(ctx, { size: size * 0.36, weight: 560, color: "" });
    return valueWidth + size * 0.09 + ctx.measureText(unit).width;
  };
  let size = largest;
  while (size > 40 && figures.some((figure) => width(size, figure) > column - 28)) size -= 2;
  figures.forEach((figure, i) => {
    const x = MARGIN + i * column;
    text(ctx, figure.label, x, y, { size: 25, weight: 520, color: token("--stage-ink-soft") });
    const end = text(ctx, figure.value, x, y + 14 + largest * 0.76, { size, weight: 650, stretch: "condensed", color: token("--stage-ink") });
    if (figure.unit) text(ctx, figure.unit, x + end + size * 0.09, y + 14 + largest * 0.76, { size: size * 0.36, weight: 560, color: token("--stage-ink-soft") });
  });
}

/** The runs of consecutive readings, as points of the drawing: a hole in the readings stays a hole. */
function runs(series: Series, xOf: (i: number) => number, yOf: (v: number) => number): [number, number][][] {
  const found: [number, number][][] = [];
  let open: [number, number][] | undefined;
  series.forEach((value, i) => {
    if (value === null) {
      open = undefined;
      return;
    }
    if (!open) found.push((open = []));
    open.push([xOf(i), yOf(value)]);
  });
  return found.filter((run) => run.length > 1);
}

function drawRuns(ctx: Ctx, lines: [number, number][][], floorY: number, fill: CanvasGradient, stroke: { color: string; width: number }): void {
  for (const line of lines) {
    const [first, last] = [line[0], line.at(-1)] as [[number, number], [number, number]];
    const path = new Path2D();
    line.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
    const area = new Path2D(path);
    area.lineTo(last[0], floorY);
    area.lineTo(first[0], floorY);
    area.closePath();
    ctx.fillStyle = fill;
    ctx.fill(area);
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke(path);
  }
}

function drawHeading(ctx: Ctx, name: string, aside: string, y: number, token: Token): void {
  text(ctx, name, MARGIN, y, { size: 28, weight: 640, stretch: "semi-expanded", color: token("--stage-ink") });
  text(ctx, aside, IMAGE_WIDTH - MARGIN, y, { size: 24, weight: 500, color: token("--stage-ink-soft"), align: "right" });
}

/** The road ridden, from edge to edge like a horizon. */
function drawRelief(ctx: Ctx, relief: NonNullable<RaceImage["relief"]>, top: number, bottom: number, token: Token): void {
  drawHeading(ctx, t("Course relief"), relief.highest, top + 24, token);
  const floorY = bottom - 40;
  const peakY = top + 60;
  const known = relief.altM.filter((v) => v !== null);
  const low = Math.min(...known);
  const range = Math.max(MIN_RELIEF_M, Math.max(...known) - low);
  const baseY = floorY - 26;
  const lines = runs(relief.altM, (i) => MARGIN + (i / (relief.altM.length - 1)) * INNER, (v) => baseY - ((v - low) / range) * (baseY - peakY));
  const fill = ctx.createLinearGradient(0, peakY, 0, floorY);
  fill.addColorStop(0, token("--moss"));
  fill.addColorStop(1, token("--forest"));
  drawRuns(ctx, lines, floorY, fill, { color: token("--lichen"), width: 4 });
  const label: TextStyle = { size: 22, weight: 500, color: token("--stage-ink-soft") };
  text(ctx, relief.start, MARGIN, bottom - 6, label);
  text(ctx, relief.end, IMAGE_WIDTH - MARGIN, bottom - 6, { ...label, align: "right" });
}

/** Round watts from zero up to the highest point of the curve, four lines at most. */
function powerTicks(peak: number): number[] {
  const step = [50, 100, 200, 250, 500, 1000].find((s) => peak / s < 4) ?? Math.ceil(peak / 4000) * 1000;
  return Array.from({ length: Math.floor(peak / step) + 1 }, (_, i) => i * step);
}

function drawPower(ctx: Ctx, power: NonNullable<RaceImage["power"]>, top: number, bottom: number, token: Token): void {
  drawHeading(ctx, t("Power"), "W", top + 24, token);
  const left = MARGIN + 58;
  const width = IMAGE_WIDTH - MARGIN - left;
  const floorY = bottom - 40;
  const roofY = top + 60;
  const { watts, startS, endS } = power;
  // A race without pedaling would divide by zero.
  const max = Math.max(50, ...watts.map((v) => v ?? 0));
  const ticks = powerTicks(max);
  const yOf = (v: number) => floorY - (v / max) * (floorY - roofY);
  const label: TextStyle = { size: 22, weight: 500, color: token("--stage-ink-soft") };
  for (const tick of ticks) {
    ctx.fillStyle = token("--stage-line");
    ctx.fillRect(left, yOf(tick) - 1, width, 2);
    text(ctx, fmtInt(tick), left - 14, yOf(tick) + 8, { ...label, align: "right" });
  }
  const fill = ctx.createLinearGradient(0, roofY, 0, floorY);
  fill.addColorStop(0, `rgb(from ${token("--series")} r g b / 0.34)`);
  fill.addColorStop(1, faded(token("--series")));
  const lines = runs(watts, (i) => left + ((i + 0.5) / watts.length) * width, yOf);
  drawRuns(ctx, lines, floorY, fill, { color: token("--series"), width: 3.5 });
  const everyS = niceTimeStep(endS - startS, 6);
  for (let atS = Math.ceil(startS / everyS) * everyS; atS <= endS; atS += everyS) {
    const x = left + ((atS - startS) / (endS - startS)) * width;
    const align = x > IMAGE_WIDTH - MARGIN - 40 ? "right" : x < left + 30 ? "left" : "center";
    text(ctx, fmtClock(atS), x, bottom - 6, { ...label, align });
  }
}

/** Draws the image on `canvas`. The colors are the app's tokens as they apply to that element. */
export async function drawRaceImage(canvas: HTMLCanvasElement, image: RaceImage): Promise<void> {
  // The canvas would otherwise fall back to a system font until the page has used each cut.
  await Promise.all([500, 650, 720].map((weight) => document.fonts.load(`${weight} 40px "Archivo Variable"`)));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No canvas");
  const styles = getComputedStyle(canvas);
  const token: Token = (name) => styles.getPropertyValue(name).trim();
  canvas.width = IMAGE_WIDTH * SCALE;
  canvas.height = IMAGE_HEIGHT * SCALE;
  ctx.scale(SCALE, SCALE);

  drawStage(ctx, token);
  drawEmblem(ctx, MARGIN - 6, 58, 62, token);
  text(ctx, "Borduro", MARGIN + 66, 101, { size: 34, weight: 700, stretch: "semi-expanded", color: token("--stage-ink") });
  text(ctx, `${image.kind} · ${image.date}`, IMAGE_WIDTH - MARGIN, 100, { size: 26, weight: 500, color: token("--stage-ink-soft"), align: "right" });

  const { lines, style } = fitTitle(ctx, image.title, token("--stage-ink"));
  let y = 172;
  for (const line of lines) {
    y += style.size;
    text(ctx, line, MARGIN - 4, y, style);
  }
  y += 86;
  drawFigures(ctx, image.figures, y, 124, token);
  y += 124;
  if (image.personal.length > 0) {
    y += 62;
    drawFigures(ctx, image.personal, y, 78, token);
    y += 78;
  }

  const top = y + 62;
  const bottom = IMAGE_HEIGHT - 60;
  const gap = 44;
  if (image.relief && image.power) {
    const middle = top + (bottom - top - gap) * 0.46;
    drawRelief(ctx, image.relief, top, middle, token);
    drawPower(ctx, image.power, middle + gap, bottom, token);
  } else if (image.relief) drawRelief(ctx, image.relief, top, bottom, token);
  else if (image.power) drawPower(ctx, image.power, top, bottom, token);
}

export async function pngOf(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("No image");
  return new Uint8Array(await blob.arrayBuffer());
}
