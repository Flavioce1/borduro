/**
 * Compares models from the answers saved by run.ts, and draws the charts of docs/COACH-MODELS.md.
 *
 *   npx tsx scripts/coach-eval/compare.ts                 # tables of the published comparison
 *   npx tsx scripts/coach-eval/compare.ts my-answers/     # the same tables for your own files
 *   npx tsx scripts/coach-eval/compare.ts --charts docs/images
 *
 * The answers are scored again each time with the current checks (check.ts) and situations (scenarios.ts): a check
 * that changes applies to every model, without asking them anything again.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { toSpokenText } from "../../src/coach/spoken";
import { gradesChart, speedChart, type Theme } from "./charts";
import { checkAnswer, GRADES, requestOf, type AnswerCheck, type Grade } from "./check";
import { SCENARIOS, type Scenario } from "./scenarios";

/** What run.ts saves with --out. */
export interface AnswersFile {
  model: string;
  provider: string;
  date: string;
  /** Absent when the server chose. */
  temperature?: number;
  runs: number;
  /** With --provider local or --cloud-sampling: the seed of each run, and the token limit. */
  seeds?: number[];
  maxTokens?: number;
  /** The fields of --extra-body. */
  extraBody?: Record<string, unknown>;
  /** Host name of the API given with --url. */
  apiHost?: string;
  answers: SavedAnswer[];
}

export interface SavedAnswer {
  scenario: string;
  run: number;
  text: string;
  /** Only when the questions were asked one at a time. */
  firstMs?: number;
  totalMs?: number;
  promptTokens?: number;
  error?: string;
}

export interface Scored {
  scenario: Scenario;
  run: number;
  text: string;
  check: AnswerCheck;
}

const CASES = new Map(SCENARIOS.map((scenario) => [scenario.name, { scenario, ...requestOf(scenario) }]));

/** Scores saved answers; those to a situation that no longer exists are left out. */
export function scoreAnswers(answers: readonly SavedAnswer[]): Scored[] {
  return answers.flatMap(({ scenario: name, run, text }) => {
    const known = CASES.get(name);
    return known ? [{ scenario: known.scenario, run, text, check: checkAnswer(text, known.request, known.scenario) }] : [];
  });
}

/**
 * What the rider hears without any model, or when the app rejects what the model said: the computed answer. It is the
 * score a model must beat to be worth installing.
 */
export function computedAnswers(): Scored[] {
  return scoreAnswers([...CASES.values()].map(({ scenario, quickText }) => ({ scenario: scenario.name, run: 1, text: toSpokenText(quickText, scenario.context.language) })));
}

/** The computed answers of the published comparison, which the readers graded. The app may word them otherwise since. */
export const publishedComputedAnswers = (): Scored[] => scoreAnswers(readJson<AnswersFile>(here("./results/computed.json")).answers);

export const share = (scored: readonly Scored[], test: (s: Scored) => boolean) => (scored.length === 0 ? 0 : scored.filter(test).length / scored.length);

export const gradeShares = (scored: readonly Scored[]) =>
  Object.fromEntries(GRADES.map((grade) => [grade, share(scored, (s) => s.check.grade === grade)])) as Record<Grade, number>;

const isGood = (s: Scored) => s.check.grade === "good";
const isFrench = (s: Scored) => s.scenario.context.language === "fr";

/** How a situation served before the comparison: a score on those that helped to write the prompt flatters it. */
const HISTORY: Record<string, (s: Scored) => boolean> = {
  "Read to write the prompt": (s) => !!s.scenario.tuned,
  "Chose the French wording": (s) => !s.scenario.tuned && isFrench(s),
  "Never used": (s) => !s.scenario.tuned && !isFrench(s),
};

/** Repeatable pseudo-random numbers (mulberry32): the same answers always give the same intervals. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const DRAWS = 4000;

/**
 * 95 % interval of a value per situation, by drawing the situations again with replacement. The runs of a situation
 * stay together: three answers to the same question are not three independent proofs.
 */
export function interval(perSituation: readonly number[]): [low: number, high: number] {
  const n = perSituation.length;
  if (n === 0) return [0, 0];
  const next = random(1);
  const means = Array.from({ length: DRAWS }, () => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += perSituation[Math.floor(next() * n)]!;
    return sum / n;
  }).sort((a, b) => a - b);
  return [means[Math.floor(0.025 * DRAWS)]!, means[Math.ceil(0.975 * DRAWS) - 1]!];
}

/** Share of good answers in each situation, in the order of SCENARIOS. */
export function goodBySituation(scored: readonly Scored[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const { name } of SCENARIOS) {
    const own = scored.filter((s) => s.scenario.name === name);
    if (own.length > 0) out.set(name, share(own, isGood));
  }
  return out;
}

/** Good answers of one model minus those of another on the same situations: an interval without 0 is a real difference. */
export function difference(a: readonly Scored[], b: readonly Scored[]): { mean: number; low: number; high: number } {
  const other = goodBySituation(b);
  const deltas = [...goodBySituation(a)].flatMap(([name, value]) => (other.has(name) ? [value - other.get(name)!] : []));
  const [low, high] = interval(deltas);
  return { mean: deltas.reduce((sum, d) => sum + d, 0) / Math.max(1, deltas.length), low, high };
}

/** A measured model of models.json. A hosted one has no file, and its maker may not publish the rest. */
export interface ModelInfo {
  id: string;
  label: string;
  maker: string;
  licence: string;
  /** Runs on its provider's servers, not on the rider's computer. */
  hosted?: boolean;
  released?: string;
  parametersB?: number;
  fileGB?: number;
  gguf?: string;
  ollama?: string;
}

/** A model of models.json that is still to be measured: it has no id until its provider gives one. */
export interface PlannedModel {
  label: string;
  maker: string;
  hosted?: boolean;
  planned: true;
}

export interface Model extends ModelInfo {
  scored: Scored[];
  firstMs?: number;
  totalMs?: number;
}

/**
 * The three words that come back in the answers to the most situations. A model that repeats its instructions passes
 * every other check: one of them told riders to "rester dans les roues" in nearly every situation, alone on the road
 * included, because the instructions gave these words as an example.
 */
export function mostRepeated(scored: readonly Scored[]): { phrase: string; situations: number; share: number } {
  const seen = new Map<string, Set<string>>();
  for (const { text, scenario } of scored) {
    const words = text.toLowerCase().replaceAll("’", "'").match(/\p{L}+(?:['-]\p{L}+)*/gu) ?? [];
    for (let i = 0; i + 3 <= words.length; i++) {
      const phrase = words.slice(i, i + 3).join(" ");
      seen.set(phrase, (seen.get(phrase) ?? new Set()).add(scenario.name));
    }
  }
  const [phrase, names] = [...seen].reduce((best, next) => (next[1].size > best[1].size ? next : best), ["", new Set<string>()] as [string, Set<string>]);
  return { phrase, situations: names.size, share: names.size / Math.max(1, new Set(scored.map((s) => s.scenario.name)).size) };
}

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? undefined : (sorted[Math.floor(sorted.length / 2)] as number);
};

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const readJson = <T>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;

const modelsFile = () => readJson<(ModelInfo | PlannedModel)[]>(here("./models.json"));
export const knownModels = (): ModelInfo[] => modelsFile().flatMap((m) => ("planned" in m ? [] : [m]));
export const plannedModels = (): PlannedModel[] => modelsFile().flatMap((m) => ("planned" in m ? [m] : []));

function readAnswers(folder: string): Map<string, AnswersFile> {
  if (!existsSync(folder)) return new Map();
  const files = readdirSync(folder).filter((f) => f.endsWith(".json"));
  return new Map(files.map((f) => readJson<AnswersFile>(join(folder, f))).map((file) => [file.model, file]));
}

function load(answersFolder: string, speedFolder: string): Model[] {
  const known = new Map(knownModels().map((m) => [m.id, m]));
  const speed = readAnswers(speedFolder);
  return [...readAnswers(answersFolder).values()]
    .map((file) => {
      const timed = (speed.get(file.model) ?? file).answers;
      return {
        ...(known.get(file.model) ?? { id: file.model, label: file.model, maker: "", licence: "" }),
        scored: scoreAnswers(file.answers),
        firstMs: median(timed.flatMap((a) => a.firstMs ?? [])),
        totalMs: median(timed.flatMap((a) => a.totalMs ?? [])),
      };
    })
    .sort((a, b) => share(b.scored, isGood) - share(a.scored, isGood));
}

const pct = (value: number) => `${Math.round(value * 100)}`;
const seconds = (ms: number | undefined) => (ms === undefined ? "" : `${(ms / 1000).toFixed(1)} s`);

function table(head: string[], rows: string[][]): string {
  return [head, head.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n");
}

const signed = (value: number) => `${value > 0 ? "+" : ""}${pct(value)}`;

function gap(a: readonly Scored[], b: readonly Scored[]): string {
  const { mean, low, high } = difference(a, b);
  return `${signed(mean)} (${signed(low)} to ${signed(high)})`;
}

const nameOf = ({ label, hosted }: Pick<ModelInfo, "label" | "hosted">) => (hosted ? `${label} (hosted)` : label);

/** The times of hosted models include the network and the provider's queue: they stay out of the columns of the others. */
function hostedTimes(models: readonly Model[]): string[] {
  const times = models.flatMap((m) =>
    m.hosted && m.firstMs !== undefined && m.totalMs !== undefined ? [`${m.label} first words ${seconds(m.firstMs)}, whole answer ${seconds(m.totalMs)}`] : [],
  );
  return times.length === 0 ? [] : [`Hosted models, through the network: ${times.join("; ")}`];
}

/**
 * `models` go from the best to the worst. `today` adds the row of the current code when `computed` is the published
 * one. `planned` models only show beside a measured hosted model.
 */
export function tables(models: readonly Model[], computed: Model, today: readonly Model[] = [], planned: readonly PlannedModel[] = []): string {
  // The reference is a local model, so that measuring a hosted one does not move the published differences.
  const best = models.find((m) => !m.hosted);
  const counted = (best ?? models[0]!).scored;
  const situations = new Set(counted.map((s) => s.scenario.name));
  const answers = counted.length;
  const kinds = [...new Set(SCENARIOS.map((s) => s.expect.kind))];
  const groups = Object.entries(HISTORY).map(([name, keep]) => ({ name: `${name} (${counted.filter((s) => s.run === 1 && keep(s)).length})`, keep }));
  const upcoming = models.some((m) => m.hosted) ? planned : [];
  const withPlanned = (head: string[], rows: string[][]) =>
    [
      table(head, [...rows, ...upcoming.map((m) => [nameOf(m), ...head.slice(1).map(() => "—")])]),
      ...upcoming.map((m) => `${m.label}: not measured yet. It will be measured with the same protocol once it is available.`),
    ].join("\n\n");
  return [
    `${situations.size} situations, ${answers} answers per model, in percent.`,
    withPlanned(
      ["Model", "Good", "95 % interval", ...GRADES.slice(1).map((g) => g[0]!.toUpperCase() + g.slice(1)), "File", "First words", "Whole answer"],
      [...models, computed, ...today].map((m) => {
        const [low, high] = interval([...goodBySituation(m.scored).values()]);
        const g = gradeShares(m.scored);
        const times = m.hosted ? ["", ""] : [seconds(m.firstMs), seconds(m.totalMs)];
        return [nameOf(m), `**${pct(g.good)}**`, `${pct(low)} to ${pct(high)}`, ...GRADES.slice(1).map((k) => pct(g[k])), m.fileGB ? `${m.fileGB.toFixed(1)} GB` : "", ...times];
      }),
    ),
    ...hostedTimes(models),
    "Share of answers that pass each check, whether the app gives them or not.",
    withPlanned(
      ["Model", "No invented number", "Expected content", "Nothing false", "No false alarm", "35 words", "2 numbers", "Wording", "Language"],
      models.map(({ scored, ...m }) => [
        nameOf(m),
        pct(share(scored, (s) => s.check.invented.length === 0)),
        pct(share(scored.filter((s) => s.check.expected !== undefined), (s) => s.check.expected === true)),
        pct(share(scored.filter((s) => s.scenario.wrong), (s) => !s.check.wrong)),
        pct(share(scored, (s) => !s.check.falseAlarm)),
        pct(share(scored, (s) => !s.check.tooLong)),
        pct(share(scored, (s) => !s.check.tooManyNumbers)),
        pct(share(scored, (s) => s.check.style.length === 0)),
        pct(share(scored, (s) => !s.check.otherLanguage)),
      ]),
    ),
    "Good answers by language, and by what the situation served for before.",
    withPlanned(
      ["Model", "English", "French", ...groups.map((g) => g.name)],
      [...models, computed, ...today].map(({ scored, ...m }) => [
        nameOf(m),
        ...[(s: Scored) => !isFrench(s), isFrench, ...groups.map((g) => g.keep)].map((keep) => pct(share(scored.filter(keep), isGood))),
      ]),
    ),
    "Good answers by kind of question.",
    withPlanned(
      ["Model", ...kinds],
      [...models, computed, ...today].map(({ scored, ...m }) => [nameOf(m), ...kinds.map((k) => pct(share(scored.filter((s) => s.scenario.expect.kind === k), isGood)))]),
    ),
    "Words that come back in the most situations, with their share of the situations in that language.",
    withPlanned(
      ["Model", "English", "French"],
      models.map(({ scored, ...m }) => [
        nameOf(m),
        ...[scored.filter((s) => !isFrench(s)), scored.filter(isFrench)].map((own) => {
          const { phrase, share: part } = mostRepeated(own);
          return phrase ? `"${phrase}", ${pct(part)}` : "";
        }),
      ]),
    ),
    "Difference in good answers on the same situations, in points, with its 95 % interval.",
    withPlanned(
      ["Model", ...(best ? [`Against ${best.label}`] : []), "Against the computed answer"],
      models.map((m) => [nameOf(m), ...(best ? [m === best ? "" : gap(m.scored, best.scored)] : []), gap(m.scored, computed.scored)]),
    ),
  ].join("\n\n");
}

/** What the charts draw: local models only. */
export function chartData(models: readonly Model[], computed: Model) {
  const local = models.filter((m) => !m.hosted);
  return {
    grades: [...local, computed].map((m) => ({ label: m.label, shares: gradeShares(m.scored) })),
    speeds: local.flatMap((m) => (m.firstMs === undefined ? [] : [{ label: m.label, good: share(m.scored, isGood), firstS: m.firstMs / 1000 }])),
  };
}

function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { charts: { type: "string" }, speed: { type: "string" } } });
  const models = load(positionals[0] ?? here("./results/answers"), values.speed ?? here("./results/speed"));
  if (models.length === 0) throw new Error("No answers found: save some with run.ts --out.");
  const noModel = (label: string, scored: Scored[]): Model => ({ id: "", label, maker: "", licence: "", scored });
  // The published answers are compared with what the app said the same day, your own with what it says now.
  const published = positionals[0] === undefined;
  const computed = noModel("No model", published ? publishedComputedAnswers() : computedAnswers());
  console.log(tables(models, computed, published ? [noModel("No model, code of today", computedAnswers())] : [], plannedModels()));
  if (!values.charts) return;
  const { grades, speeds } = chartData(models, computed);
  for (const theme of ["light", "dark"] as Theme[]) {
    writeFileSync(join(values.charts, `coach-models-${theme}.svg`), gradesChart(grades, theme));
    if (speeds.length > 0) writeFileSync(join(values.charts, `coach-models-speed-${theme}.svg`), speedChart(speeds, theme));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
