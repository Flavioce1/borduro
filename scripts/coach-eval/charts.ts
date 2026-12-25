/** Charts of the model comparison, as SVG files that GitHub shows in the light or the dark theme. */
import { GRADES, type Grade } from "./check";

export type Theme = "light" | "dark";

const INK = {
  light: { surface: "#ffffff", text: "#191919", soft: "#666666", grid: "#e7e7e7", axis: "#c2c2c2", mark: "#257de0", blocked: "#c2c2c2", onBlocked: "#0b0b0b" },
  dark: { surface: "#0d1117", text: "#efefef", soft: "#9c9c9c", grid: "#303030", axis: "#474747", mark: "#338ced", blocked: "#5c5c5c", onBlocked: "#ffffff" },
} as const;

const GRADE_LOOK: Record<Grade, { fill?: string; on?: string; name: string }> = {
  good: { fill: "#0aac23", on: "#ffffff", name: "Good" },
  clumsy: { fill: "#fbb315", on: "#0b0b0b", name: "Right, but hard to follow by ear" },
  beside: { fill: "#f18a59", on: "#0b0b0b", name: "Misses the point" },
  wrong: { fill: "#dc3c3d", on: "#ffffff", name: "False or dangerous" },
  blocked: { name: "Blocked by the app, computed answer read instead" },
};

const FONT = `font-family="system-ui, -apple-system, 'Segoe UI', sans-serif"`;
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const round = (value: number) => Math.round(value * 10) / 10;

function svg(width: number, height: number, theme: Theme, title: string, body: string[]): string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escape(title)}" ${FONT}>`,
    `<rect width="${width}" height="${height}" fill="${INK[theme].surface}"/>`,
    ...body,
    "</svg>\n",
  ].join("\n");
}

const text = (x: number, y: number, content: string, fill: string, more = "") => `<text x="${round(x)}" y="${round(y)}" fill="${fill}" ${more}>${escape(content)}</text>`;

/** One bar per model: what the rider ends up with, from the good answers to those the app blocks. */
export function gradesChart(models: readonly { label: string; shares: Record<Grade, number> }[], theme: Theme, title = "What the rider ends up with, graded by the script"): string {
  const ink = INK[theme];
  const used = GRADES.filter((grade) => models.some((m) => m.shares[grade] > 0));
  const [left, right, top, row, bar] = [168, 24, 96, 32, 20];
  const width = 860;
  const plot = width - left - right;
  const height = top + models.length * row + 34;
  const body = [text(24, 30, title, ink.text, `font-size="17" font-weight="600"`)];

  let legendX = 24;
  let legendY = 56;
  for (const grade of used) {
    const { fill, name } = GRADE_LOOK[grade];
    const itemWidth = 22 + name.length * 6.6;
    if (legendX + itemWidth > width - 16) [legendX, legendY] = [24, legendY + 20];
    body.push(`<rect x="${round(legendX)}" y="${legendY - 9}" width="10" height="10" rx="3" fill="${fill ?? ink.blocked}"/>`, text(legendX + 16, legendY, name, ink.soft, `font-size="12"`));
    legendX += itemWidth + 14;
  }

  for (const tick of [0, 25, 50, 75, 100]) {
    const x = left + (plot * tick) / 100;
    body.push(`<line x1="${round(x)}" x2="${round(x)}" y1="${top - 6}" y2="${height - 28}" stroke="${tick === 0 ? ink.axis : ink.grid}"/>`);
    body.push(text(x, height - 12, `${tick} %`, ink.soft, `font-size="12" text-anchor="middle"`));
  }
  models.forEach(({ label, shares }, i) => {
    const y = top + i * row;
    body.push(text(left - 12, y + bar / 2 + 4.5, label, ink.text, `font-size="13" text-anchor="end"`));
    let x = left;
    for (const grade of GRADES) {
      const w = plot * shares[grade];
      const { fill, on } = GRADE_LOOK[grade];
      // Two pixels of surface between neighbors.
      if (w > 2) body.push(`<rect x="${round(x)}" y="${y}" width="${round(w - 2)}" height="${bar}" rx="3" fill="${fill ?? ink.blocked}"/>`);
      if (w > 30) body.push(text(x + (w - 2) / 2, y + bar / 2 + 4.2, `${Math.round(shares[grade] * 100)}`, on ?? ink.onBlocked, `font-size="12" text-anchor="middle"`));
      x += w;
    }
  });
  return svg(width, height, theme, "Share of good, clumsy, off-target, false and blocked answers for each model", body);
}

/** Quality against the wait before the first words. */
export function speedChart(models: readonly { label: string; good: number; firstS: number }[], theme: Theme): string {
  const ink = INK[theme];
  const [width, height, left, right, top, bottom] = [860, 420, 64, 120, 60, 56];
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const maxS = Math.max(1, Math.ceil(Math.max(...models.map((m) => m.firstS))));
  const x = (s: number) => left + (plotW * s) / maxS;
  const y = (good: number) => top + plotH * (1 - good);
  const body = [text(24, 30, "Good answers against the wait for the first words", ink.text, `font-size="17" font-weight="600"`)];
  for (const tick of [0, 25, 50, 75, 100]) {
    body.push(`<line x1="${left}" x2="${width - right}" y1="${round(y(tick / 100))}" y2="${round(y(tick / 100))}" stroke="${tick === 0 ? ink.axis : ink.grid}"/>`);
    body.push(text(left - 10, y(tick / 100) + 4, `${tick} %`, ink.soft, `font-size="12" text-anchor="end"`));
  }
  const step = maxS > 8 ? 2 : 1;
  for (let s = 0; s <= maxS; s += step) body.push(text(x(s), height - bottom + 20, `${s} s`, ink.soft, `font-size="12" text-anchor="middle"`));
  body.push(text(left + plotW / 2, height - 12, "Median time to the first words, on the 4-core cloud computer of the test", ink.soft, `font-size="12" text-anchor="middle"`));

  // Labels beside their dot, moved down when they would cover the one above.
  const placed: { x: number; y: number }[] = [];
  for (const m of [...models].sort((a, b) => b.good - a.good)) {
    const at = { x: x(m.firstS), y: y(m.good) };
    let labelY = at.y + 4;
    while (placed.some((p) => Math.abs(p.x - at.x) < 110 && Math.abs(p.y - labelY) < 14)) labelY += 2;
    placed.push({ x: at.x, y: labelY });
    if (Math.abs(labelY - at.y - 4) > 6) body.push(`<line x1="${round(at.x)}" y1="${round(at.y)}" x2="${round(at.x + 9)}" y2="${round(labelY - 4)}" stroke="${ink.axis}"/>`);
    body.push(`<circle cx="${round(at.x)}" cy="${round(at.y)}" r="5" fill="${ink.mark}" stroke="${ink.surface}" stroke-width="2"/>`);
    body.push(text(at.x + 11, labelY, m.label, ink.text, `font-size="12"`));
  }
  return svg(width, height, theme, "Share of good answers of each model against its median time to the first words", body);
}
