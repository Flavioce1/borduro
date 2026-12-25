/**
 * Voice evaluation, optional: seconds per question, on this computer and with nothing else running.
 *
 *   npx tsx scripts/hearing-eval/speed.ts --data <folder> --questions 30 --threads 2,4 base small …
 *
 * Every configuration takes the same clips of the `race` condition, one clip at a time and in turn, so that a slow
 * moment of the computer falls on all of them. One clip is transcribed first and not counted. For whisper-cli the time
 * is the whole process, model loading included, as in the app; the other engines keep their model loaded.
 * Prints the median and the 95th percentile.
 */
import { parseArgs } from "node:util";
import { readWav } from "./audio";
import { clipFile, manifestFile, readJsonl, type Clip } from "./questions";
import { recognizer } from "./recognize";

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: { data: { type: "string" }, set: { type: "string", default: "dev" }, questions: { type: "string", default: "30" }, threads: { type: "string", default: "2,4" } },
});
if (!args.data || positionals.length === 0) throw new Error("Give --data and at least one configuration.");
const data = args.data;
const set = args.set;

const race = readJsonl<Clip>(manifestFile(data, set, "captured")).filter((c) => c.condition === "race");
const step = Math.max(1, Math.floor(race.length / Number(args.questions)) | 1);
const clips = race.filter((_, i) => i % step === 0).slice(0, Number(args.questions));
const runs = args.threads.split(",").flatMap((t) => positionals.map((name) => ({ name, threads: Number(t), recognize: recognizer(name, data, Number(t)), ms: [] as number[] })));
for (const [i, clip] of [clips[0]!, ...clips].entries()) {
  const { samples } = readWav(clipFile(data, set, "captured", clip));
  for (const run of runs) {
    const { ms } = await run.recognize(samples, clip.stopAt, clip.lang);
    if (i > 0) run.ms.push(ms);
  }
}
for (const { name, threads, ms } of runs) {
  ms.sort((a, b) => a - b);
  const at = (p: number) => (ms[Math.min(ms.length - 1, Math.floor(p * ms.length))]! / 1000).toFixed(2);
  console.log(`${name.padEnd(18)} ${threads} threads  median ${at(0.5)} s  95th percentile ${at(0.95)} s  (${ms.length} questions)`);
}
