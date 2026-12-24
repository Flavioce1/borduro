/**
 * How well does the app understand a rider's question? Runs the parser over the labelled questions and prints how many
 * it reads right, sends to the language model, or takes for something else.
 *
 *   npx tsx scripts/question-eval/run.ts                      # both sets
 *   npx tsx scripts/question-eval/run.ts examples --errors    # and list what went wrong
 *
 * `examples` (src/coach/questionExamples.json) is the set the rules were written with and that the app compares new
 * questions with, each one scored without its own label. `heldout` was written apart and never read while writing the
 * rules, so it tells how the parser does on questions it was not made for: do not list its errors to write new rules.
 * The questions are made up: no recording of a real rider.
 */
import { readFileSync } from "node:fs";
import { scoreText, tally, type LabelledQuestion, type Outcome } from "./score";

const args = process.argv.slice(2);
const sets = args.filter((a) => !a.startsWith("--"));

const percent = (n: number, of: number) => `${((100 * n) / Math.max(1, of)).toFixed(0)} %`.padStart(6);
function line(label: string, outcomes: readonly Outcome[]): void {
  const t = tally(outcomes);
  console.log(`${label.padEnd(18)}${String(t.n).padStart(5)}${percent(t.right, t.n)}${percent(t.free, t.n)}${percent(t.wrong, t.n)}`);
}

const FILES: Record<string, URL> = {
  examples: new URL("../../src/coach/questionExamples.json", import.meta.url),
  heldout: new URL("./heldout.json", import.meta.url),
};

for (const set of sets.length > 0 ? sets : Object.keys(FILES)) {
  const file = FILES[set] ?? set;
  const results = scoreText(JSON.parse(readFileSync(file, "utf8")) as LabelledQuestion[]);
  const group = (keep: (q: LabelledQuestion) => boolean) => results.filter((r) => keep(r.question)).map((r) => r.outcome);
  console.log(`\n${set.padEnd(18)}    n right  free wrong`);
  line("all", group(() => true));
  line("French", group((q) => q.lang === "fr"));
  line("English", group((q) => q.lang === "en"));
  for (const tag of [...new Set(results.flatMap((r) => r.question.tags))].sort()) line(`  ${tag}`, group((q) => q.tags.includes(tag)));
  for (const intent of [...new Set(results.map((r) => r.question.expect.intent))].sort()) line(`  ${intent}`, group((q) => q.expect.intent === intent));
  if (!args.includes("--errors")) continue;
  for (const { question: q, got, outcome } of results) {
    if (outcome !== "right") console.log(`${outcome}\t${q.id}\t${q.text}\n\t\texpected ${JSON.stringify(q.expect)}\n\t\tgot      ${JSON.stringify(got)}`);
  }
}
