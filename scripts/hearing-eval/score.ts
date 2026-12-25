/**
 * Voice evaluation, step 5: scores transcripts, and compares configurations on the same clips.
 *
 *   npx tsx scripts/hearing-eval/score.ts --data <folder> --set dev --questions <file.json> base          # one configuration
 *   npx tsx scripts/hearing-eval/score.ts --data <folder> --set dev --questions <file.json> base sinc …   # each against the first
 *   npx tsx scripts/hearing-eval/score.ts --data <folder> --set dev-nothing base prompt                  # clips without speech
 *
 * Words: word error rate (case, punctuation and the way numbers and units are written do not count).
 * Meaning: the transcript goes through parseQuestion and is judged as in scripts/question-eval: right, free (the parser
 * gives up and the language model answers) or wrong. "typed" is the same score for the question as typed, the best this
 * parser can do. `better` and `worse` count the clips whose meaning changed (wrong < free < right), with the
 * probability of such a split by chance (two-sided sign test); `words` counts the clips with fewer and more word errors.
 *
 * --conditions clean,race and --lang fr narrow the clips; --show better|worse prints the changed transcripts of a
 * comparison (never use it on the held-out set). --parser <questions.ts> tries another version of the parser on the
 * same transcripts. For clips without speech, prints what was invented.
 */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { outcome, type Outcome } from "../question-eval/score";
import { loadQuestions, readJsonl } from "./questions";
import { editDistance, normalize } from "./words";

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    data: { type: "string" },
    set: { type: "string", default: "dev" },
    questions: { type: "string" },
    conditions: { type: "string" },
    lang: { type: "string" },
    show: { type: "string" },
    parser: { type: "string", default: path.join(import.meta.dirname, "..", "..", "src", "coach", "questions.ts") },
  },
});
if (!args.data || positionals.length === 0) throw new Error("Give --data and at least one configuration.");

const { parseQuestion } = (await import(pathToFileURL(path.resolve(args.parser)).href)) as typeof import("../../src/coach/questions");
/** The parser knows many of the tuning questions as examples: each is judged without its own. */
const parse = (text: string) => parseQuestion(text, { unseen: true });

interface Row {
  key: string;
  id: string;
  lang: string;
  condition: string;
  transcript: string;
  ms: number;
}
interface Scored extends Row {
  meaning: Outcome;
  errors: number;
  words: number;
}

const wanted = args.conditions?.split(",");
const read = (name: string) =>
  readJsonl<Row>(path.join(args.data!, "transcripts", args.set!, `${name}.jsonl`)).filter((r) => (!wanted || wanted.includes(r.condition)) && (!args.lang || r.lang === args.lang));
const percent = (n: number, of: number) => `${((100 * n) / Math.max(1, of)).toFixed(1)}%`;

/** Two-sided sign test: how often chance alone would split n changes at least this unevenly. */
function signTest(a: number, b: number): number {
  const n = a + b;
  let [p, term] = [0, 0.5 ** n];
  for (let k = 0; k <= Math.min(a, b); k++) {
    p += term;
    term = (term * (n - k)) / (k + 1);
  }
  return Math.min(1, 2 * p);
}

if (!args.questions) {
  for (const name of positionals) {
    const rows = read(name);
    const invented = rows.filter((r) => r.transcript);
    const asked = invented.filter((r) => parse(r.transcript).intent !== "unknown");
    console.log(`${name}: text invented on ${invented.length} of ${rows.length} clips without speech, ${asked.length} understood as a question`);
    const counts = new Map<string, number>();
    for (const r of invented) counts.set(`${r.lang} ${r.condition.replace("nothing-", "")}: ${r.transcript}`, (counts.get(`${r.lang} ${r.condition.replace("nothing-", "")}: ${r.transcript}`) ?? 0) + 1);
    for (const [text, n] of counts) console.log(`  ${n}x ${text}`);
  }
  process.exit(0);
}

const questions = new Map(loadQuestions(args.questions).map((q) => [q.id, q]));
function score(row: Row): Scored {
  const q = questions.get(row.id)!;
  const said = normalize(q.said);
  return { ...row, meaning: outcome(parse(row.transcript), q), errors: editDistance(said, normalize(row.transcript)), words: said.length };
}

const RANK: Record<Outcome, number> = { wrong: 0, free: 1, right: 2 };
const configs = positionals.map((name) => ({ name, rows: new Map(read(name).map((r) => [r.key, score(r)])) }));
const conditions = [...new Set([...configs[0]!.rows.values()].map((r) => r.condition))];
const groups: [string, (r: Row) => boolean][] = [["all", () => true], ...conditions.map((c): [string, (r: Row) => boolean] => [c, (r) => r.condition === c]), ["fr", (r) => r.lang === "fr"], ["en", (r) => r.lang === "en"]];

const typed = [...questions.values()].map((q) => outcome(parse(q.text), q));
console.log(`typed: right ${percent(typed.filter((m) => m === "right").length, typed.length)}, free ${percent(typed.filter((m) => m === "free").length, typed.length)}, wrong ${percent(typed.filter((m) => m === "wrong").length, typed.length)} of ${typed.length} questions`);

for (const { name, rows } of configs) {
  const reference = configs[0]!.rows;
  const paired = name === configs[0]!.name ? undefined : reference;
  console.log(`\n${name}`);
  for (const [group, keep] of groups) {
    const mine = [...rows.values()].filter((r) => keep(r) && (!paired || paired.has(r.key)));
    if (mine.length === 0) continue;
    const count = (m: Outcome) => mine.filter((r) => r.meaning === m).length;
    const wer = (list: Scored[]) => percent(list.reduce((s, r) => s + r.errors, 0), list.reduce((s, r) => s + r.words, 0));
    let line = `  ${group.padEnd(7)} n=${String(mine.length).padStart(4)}  WER ${wer(mine).padStart(6)}  right ${percent(count("right"), mine.length).padStart(6)}  free ${percent(count("free"), mine.length).padStart(6)}  wrong ${percent(count("wrong"), mine.length).padStart(6)}`;
    if (paired) {
      const pairs = mine.map((r) => ({ now: r, before: paired.get(r.key)! }));
      const better = pairs.filter((p) => RANK[p.now.meaning] > RANK[p.before.meaning]).length;
      const worse = pairs.filter((p) => RANK[p.now.meaning] < RANK[p.before.meaning]).length;
      const fewer = pairs.filter((p) => p.now.errors < p.before.errors).length;
      const more = pairs.filter((p) => p.now.errors > p.before.errors).length;
      const before = pairs.map((p) => p.before);
      line += `  | before: WER ${wer(before)} right ${percent(before.filter((r) => r.meaning === "right").length, before.length)} | meaning +${better} -${worse} (p=${signTest(better, worse).toFixed(3)}), words +${fewer} -${more} (p=${signTest(fewer, more).toFixed(3)})`;
    }
    console.log(line);
  }
  if (paired && args.show) {
    for (const r of rows.values()) {
      const before = paired.get(r.key);
      if (!before) continue;
      const change = RANK[r.meaning] - RANK[before.meaning];
      if ((args.show === "better" && change > 0) || (args.show === "worse" && change < 0)) {
        console.log(`    ${r.key}: "${questions.get(r.id)!.said}"\n      ${before.meaning}: ${before.transcript}\n      ${r.meaning}: ${r.transcript}`);
      }
    }
  }
}
