/**
 * What a reader found in the answers, beside what the script of check.ts found.
 *
 *   npx tsx scripts/coach-eval/reading.ts                       # tables of docs/COACH-MODELS.md
 *   npx tsx scripts/coach-eval/reading.ts --charts docs/images
 *
 * The readers were two separate passes of a large language model, not people. Each saw the question, the facts and the
 * answers in random order, without the name of the model nor the grade of the script. results/reading holds the grades:
 * sample.json has 150 answers read twice, finalists.json one answer per situation for the best models.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gradesChart, type Theme } from "./charts";
import type { Grade } from "./check";
import { interval, publishedComputedAnswers, scoreAnswers, type AnswersFile, type ModelInfo, type Scored } from "./compare";

type ReaderGrade = "good" | "clumsy" | "beside" | "false";

/** `model` is "computed" for the answer the app computes without a model. */
interface Subject {
  model: string;
  scenario: string;
  run: number;
}

export interface Reading extends Subject {
  grade: ReaderGrade;
  /** The reader hesitated, or the false part does no harm ("keep it up for ten minutes"). */
  unsure?: true;
  reason: string;
  /** Why the grade was changed afterwards. */
  corrected?: string;
}

/** The same answer, graded by both readers. */
export interface TwiceRead extends Subject {
  first: ReaderGrade;
  second: ReaderGrade;
}

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const readJson = <T>(path: string) => JSON.parse(readFileSync(here(path), "utf8")) as T;
export const loadFinalists = () => readJson<{ readings: Reading[] }>("./results/reading/finalists.json").readings;
export const loadSample = () => readJson<{ readings: TwiceRead[] }>("./results/reading/sample.json").readings;

const cache = new Map<string, Scored[]>();

/** The grade the script gives to an answer a reader graded. */
export function scriptGrade({ model, scenario, run }: Subject): Grade {
  let scored = cache.get(model);
  if (!scored) {
    scored = model === "computed" ? publishedComputedAnswers() : scoreAnswers(readJson<AnswersFile>(`./results/answers/${model}.json`).answers);
    cache.set(model, scored);
  }
  const found = scored.find((s) => s.scenario.name === scenario && s.run === run);
  if (!found) throw new Error(`No saved answer of ${model} to "${scenario}", run ${run}.`);
  return found.check.grade;
}

/** Agreement of two graders beyond the one chance would give (Cohen's kappa): 0 is chance, 1 is full agreement. */
export function kappa<T>(first: readonly T[], second: readonly T[]): number {
  const n = first.length;
  const seen = first.filter((grade, i) => grade === second[i]).length / n;
  const chance = [...new Set([...first, ...second])].reduce(
    (sum, grade) => sum + (first.filter((g) => g === grade).length / n) * (second.filter((g) => g === grade).length / n),
    0,
  );
  return chance === 1 ? 1 : (seen - chance) / (1 - chance);
}

/** What the rider hears with each model: an answer the app blocks is replaced by the computed one, and by its grade. */
export function heardByRider(readings: readonly Reading[], blocked: (r: Reading) => boolean): Map<string, Reading[]> {
  const computed = new Map(readings.filter((r) => r.model === "computed").map((r) => [r.scenario, r]));
  const heard = new Map<string, Reading[]>();
  for (const r of readings) {
    const own = r.model !== "computed" && blocked(r) ? computed.get(r.scenario) : r;
    if (own) heard.set(r.model, [...(heard.get(r.model) ?? []), own]);
  }
  return heard;
}

const usable = (r: Reading) => r.grade === "good" || r.grade === "clumsy";
const isFalse = (r: Reading) => r.grade === "false";
const pct = (value: number) => `${Math.round(value * 100)}`;
const signed = (value: number) => `${value > 0 ? "+" : ""}${pct(value)}`;
const part = (readings: readonly Reading[], test: (r: Reading) => boolean) => readings.filter(test).length / readings.length;

function gap(own: readonly Reading[], base: readonly Reading[], test: (r: Reading) => boolean): string {
  const other = new Map(base.map((r) => [r.scenario, Number(test(r))]));
  const deltas = own.flatMap((r) => (other.has(r.scenario) ? [Number(test(r)) - other.get(r.scenario)!] : []));
  const [low, high] = interval(deltas);
  return `${signed(deltas.reduce((sum, d) => sum + d, 0) / Math.max(1, deltas.length))} (${signed(low)} to ${signed(high)})`;
}

function table(head: string[], rows: string[][]): string {
  return [head, head.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n");
}

function main() {
  const { values } = parseArgs({ options: { charts: { type: "string" } } });
  const labels = new Map(readJson<ModelInfo[]>("./models.json").map((m) => [m.id, m.label]));
  const label = (id: string) => labels.get(id) ?? "No model";

  const sample = loadSample();
  const [first, second] = [sample.map((r) => r.first), sample.map((r) => r.second)];
  const script = sample.map((r) => scriptGrade(r));
  const bothFalse = sample.map((r) => r.first === "false" && r.second === "false");
  const count = (test: (i: number) => boolean) => sample.filter((_, i) => test(i)).length;
  const models = (i: number) => sample[i]!.model !== "computed" && script[i] !== "blocked";
  console.log(
    [
      `${sample.length} answers read twice.`,
      `Same grade from both readers: ${pct(count((i) => first[i] === second[i]) / sample.length)} %, kappa ${kappa(first, second).toFixed(2)}.`,
      ...[first, second].map((reader, i) => `Good or not, script against reader ${i + 1}: kappa ${kappa(script.map((g) => g === "good"), reader.map((g) => g === "good")).toFixed(2)}.`),
      `Good for the script: ${count((i) => script[i] === "good")}, of which false for both readers: ${count((i) => script[i] === "good" && bothFalse[i]!)}.`,
      `Said by a model and heard: ${count(models)}, false for both readers: ${count((i) => models(i) && bothFalse[i]!)}, wrong for the script too: ${count((i) => models(i) && bothFalse[i]! && script[i] === "wrong")}.`,
      `Blocked by the app: ${count((i) => script[i] === "blocked")}, false for both readers: ${count((i) => script[i] === "blocked" && bothFalse[i]!)}.`,
    ].join("\n"),
  );

  const heard = heardByRider(loadFinalists(), (r) => scriptGrade(r) === "blocked");
  const base = heard.get("computed")!;
  const rows = [...heard].sort(([, a], [, b]) => part(a, isFalse) - part(b, isFalse) || part(b, usable) - part(a, usable));
  console.log(`\nWhat the rider hears, one answer for each of ${base.length} situations, in percent.\n`);
  console.log(
    table(
      ["Model", "Good", "Clumsy", "Misses the point", "Holds something false", "of which without doubt", "Good or clumsy, against no model", "False, against no model"],
      rows.map(([id, own]) => [
        label(id),
        ...(["good", "clumsy", "beside", "false"] as const).map((grade) => pct(part(own, (r) => r.grade === grade))),
        pct(part(own, (r) => isFalse(r) && !r.unsure)),
        ...(own === base ? ["", ""] : [gap(own, base, usable), gap(own, base, isFalse)]),
      ]),
    ),
  );
  if (!values.charts) return;
  const bars = rows.map(([id, own]) => ({
    label: label(id),
    shares: { good: part(own, (r) => r.grade === "good"), clumsy: part(own, (r) => r.grade === "clumsy"), beside: part(own, (r) => r.grade === "beside"), wrong: part(own, isFalse), blocked: 0 },
  }));
  for (const theme of ["light", "dark"] as Theme[]) writeFileSync(join(values.charts, `coach-reading-${theme}.svg`), gradesChart(bars, theme, "What the rider hears, graded by reading"));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
