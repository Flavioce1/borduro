/**
 * Voice evaluation, step 4: transcribes the captured clips with one configuration (see configs.ts).
 *
 *   npx tsx scripts/hearing-eval/transcribe.ts --data <folder> --set dev --config base
 *   npx tsx scripts/hearing-eval/transcribe.ts --data <folder> --set dev --config base --conditions clean,race --threads 4 --jobs 1
 *
 * The app's own code prepares each recording: buffers of 4096 samples, the last one lost if the rider's key cuts it,
 * encodeWav16k, whisperArgs and cleanWhisperOutput. whisper-cli is the one built by `npm run whisper:build`; the
 * models are read from <data>/models/. --stage mic skips the browser's processing; --stop tight stops every clip
 * within 80 ms of the last word. --every 2 keeps half of the questions, --limit N the first N clips.
 *
 * The configurations with another engine run in this process with sherpa-onnx, from <data>/asr/<model>/ (unpacked from
 * the "asr-models" release of github.com/k2-fsa/sherpa-onnx); their time leaves out loading the model, which the app
 * would do once.
 *
 * Appends one line per clip to <data>/transcripts/<set>/<config>[.<stage>][.<stop>].jsonl and skips those already there:
 *   { key, id, lang, condition, voice, config, transcript, raw, ms, logprob, minProb, seconds }
 * `ms` only means something with --jobs 1 on an idle computer.
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { readWav, Rng } from "./audio";
import { CLIP_RATE as RATE, clipFile, manifestFile, readJsonl, type Clip } from "./questions";
import { recognizer } from "./recognize";

const { values: args } = parseArgs({
  options: {
    data: { type: "string" },
    set: { type: "string", default: "dev" },
    config: { type: "string", default: "base" },
    conditions: { type: "string" },
    stage: { type: "string", default: "captured" },
    stop: { type: "string", default: "" },
    threads: { type: "string", default: "1" },
    jobs: { type: "string", default: "3" },
    every: { type: "string", default: "1" },
    limit: { type: "string" },
    out: { type: "string" },
  },
});
if (!args.data) throw new Error("Give --data.");
const data = args.data;
const stage = args.stage as "mic" | "captured";

const name = [args.config, stage === "mic" ? "mic" : "", args.stop].filter(Boolean).join(".");
const outFile = args.out ?? path.join(data, "transcripts", args.set, `${name}.jsonl`);
fs.mkdirSync(path.dirname(outFile), { recursive: true });

const known = new Set(fs.existsSync(outFile) ? readJsonl<Clip>(outFile).map((r) => r.key) : []);
const wanted = args.conditions?.split(",");
const ids = [...new Set(readJsonl<Clip>(manifestFile(data, args.set, stage)).map((c) => c.id))];
// Two questions in a row are read by the two speech engines: keep or leave them together.
const kept = new Set(ids.filter((_, i) => Math.floor(i / 2) % Number(args.every) === 0));
const clips = readJsonl<Clip>(manifestFile(data, args.set, stage))
  .filter((c) => (!wanted || wanted.includes(c.condition)) && kept.has(c.id))
  .slice(0, args.limit ? Number(args.limit) : undefined)
  .filter((c) => !known.has(c.key));

const recognize = recognizer(args.config, data, Number(args.threads));
async function transcribe(clip: Clip) {
  const stopAt = args.stop === "tight" && clip.speechEnd ? clip.speechEnd + Math.round(new Rng(`tight:${clip.key}`).between(-0.02, 0.08) * RATE) : clip.stopAt;
  const heard = await recognize(readWav(clipFile(data, args.set!, stage, clip)).samples, stopAt, clip.lang);
  return { key: clip.key, id: clip.id, lang: clip.lang, condition: clip.condition, voice: clip.voice, config: args.config, ...heard };
}

let next = 0;
let done = 0;
const started = Date.now();
await Promise.all(
  Array.from({ length: Number(args.jobs) }, async () => {
    while (next < clips.length) {
      const clip = clips[next++]!;
      fs.appendFileSync(outFile, `${JSON.stringify(await transcribe(clip))}\n`);
      if (++done % 100 === 0) console.log(`${name}: ${done}/${clips.length}, ${Math.round((Date.now() - started) / 1000)} s`);
    }
  }),
);
console.log(`${name}: ${done} clips transcribed into ${outFile} in ${Math.round((Date.now() - started) / 1000)} s`);
