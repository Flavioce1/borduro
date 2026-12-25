/**
 * Voice evaluation, step 1: reads the questions aloud with synthetic voices.
 *
 *   npx tsx scripts/hearing-eval/speak.ts --data <folder> --set dev --questions <file.json> --engine supertonic
 *   npx tsx scripts/hearing-eval/speak.ts --data <folder> --set dev --questions <file.json> --engine piper
 *
 * One engine per run: the two versions of sherpa-onnx they need cannot live in one process. The voice changes from
 * one question to the next, half of them Supertonic and half Piper; see voices.ts for the files to download.
 *
 * Writes, at 48 kHz and without silence around: <data>/speech/<set>/<id>.full.wav (the whole sentence) and
 * <id>.part0.wav, part1… (the same sentence cut into short breath groups, a little faster, for a rider out of breath),
 * and <id>.<engine>.json (the voice). Files already there are kept.
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { Rng, writeWav } from "./audio";
import { CLIP_RATE, loadQuestions, type Question } from "./questions";
import { speak, VOICES, type Voice } from "./voices";

const { values: args } = parseArgs({
  options: {
    data: { type: "string" },
    set: { type: "string", default: "dev" },
    questions: { type: "string" },
    engine: { type: "string", default: "supertonic" },
    threads: { type: "string", default: "3" },
  },
});
if (!args.data || !args.questions) throw new Error("Give --data and --questions.");
const set = args.set as "dev" | "heldout";
const engine = args.engine as "supertonic" | "piper";

/** Cuts a sentence into groups of at least two words, as someone out of breath does, never inside a number. */
function breathGroups(said: string, rng: Rng): string[] {
  const words = said.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  const NUMBER = /^(?:une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|quinze|seize|vingt|trente|quarante|cinquante|soixante|cents?|mille|virgule|et|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|point|and|a|half)(?:-.*)?$/i;
  const cuts = new Set<number>();
  const wanted = words.length >= 9 ? 2 : words.length >= 5 ? 1 : 0;
  const allowed = words.map((_, i) => i).filter((i) => i >= 2 && i <= words.length - 2 && !(NUMBER.test(words[i - 1]!) || NUMBER.test(words[i]!)));
  for (let tries = 0; cuts.size < wanted && tries < 20 && allowed.length > 0; tries++) {
    const at = rng.pick(allowed);
    if ([...cuts].every((c) => Math.abs(c - at) >= 2)) cuts.add(at);
  }
  const edges = [0, ...[...cuts].sort((a, b) => a - b), words.length];
  return edges.slice(1).map((end, i) => words.slice(edges[i], end).join(" "));
}

const outDir = path.join(args.data, "speech", set);
fs.mkdirSync(outDir, { recursive: true });

/** Half the questions per engine, then the engine's voices in turn. */
function plan(questions: Question[]): { q: Question; voice: Voice }[] {
  return (["en", "fr"] as const).flatMap((lang) =>
    questions
      .filter((q) => q.lang === lang)
      .flatMap((q, i) => {
        const mine = i % 2 === 0 ? "supertonic" : "piper";
        const voices = VOICES[set][lang][mine];
        return mine === engine ? [{ q, voice: voices[(i >> 1) % voices.length]! }] : [];
      }),
  );
}

const todo = plan(loadQuestions(args.questions))
  .filter(({ q }) => !fs.existsSync(path.join(outDir, `${q.id}.json`)))
  .sort((a, b) => a.voice.id.localeCompare(b.voice.id));
let done = 0;
for (const { q, voice } of todo) {
  const rng = new Rng(`${set}:${q.id}:speech`);
  const say = (name: string, text: string, speed: number) => writeWav(path.join(outDir, `${q.id}.${name}.wav`), speak(args.data!, voice, q.lang, text, speed, Number(args.threads)), CLIP_RATE);
  say("full", q.said, rng.between(0.98, 1.12));
  const groups = breathGroups(q.said, rng);
  groups.forEach((text, i) => say(`part${i}`, text, rng.between(1.08, 1.25)));
  fs.writeFileSync(path.join(outDir, `${q.id}.json`), JSON.stringify({ voice: voice.id, parts: groups.length }));
  if (++done % 25 === 0) console.log(`${done}/${todo.length}`);
}
console.log(`${engine}: ${done} questions spoken into ${outDir}`);
