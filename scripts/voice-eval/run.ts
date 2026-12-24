/**
 * Measures the coach's voice the way the rider hears it: every line of sentences.ts goes through the app's own text
 * preparation, cutting, voice worker and trimming, then the playback is laid out on a clock (a piece starts when the
 * one before it ends, or later when it is not ready). Whisper transcribes the result.
 *
 *   npx tsx scripts/voice-eval/run.ts --voices <folder> --whisper-model <ggml file> [--language fr] [--out <folder>]
 *
 * --voices is the app's "voices" folder: a missing model is downloaded there (221 MB, free, runs on this computer).
 * --out keeps each line as a WAV file. Without --whisper-model, only the timing is measured.
 * The timings depend on the computer: compare two runs of the same one, with nothing else running.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import type { NeuralVoiceService } from "../../app/main/neuralVoice";
import { downloadModel, isModelInstalled, modelDir } from "../../app/main/voiceModel";
import { DEFAULT_NEURAL_VOICE, NEURAL_MODELS, neuralVoice, type VoiceEngine } from "../../app/shared/neuralVoice";
import type { Language } from "../../src/coach/language";
import { bundledWhisper, playLine, to16k, transcribe, wordErrors, writeWav, type Heard } from "./listen";
import { openVoice } from "./engine";
import { LINES } from "./sentences";

const { values: args } = parseArgs({
  options: {
    voices: { type: "string" },
    voice: { type: "string" },
    language: { type: "string" },
    "whisper-model": { type: "string" },
    out: { type: "string" },
    json: { type: "string" },
    only: { type: "string" },
  },
});

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};
const voicesDir = path.resolve(args.voices ?? fail("Say where the voices are: --voices <folder>"));
const languages = (args.language ? [args.language] : ["fr", "en"]) as Language[];
const outDir = args.out ? path.resolve(args.out) : fs.mkdtempSync(path.join(os.tmpdir(), "voice-eval-"));
fs.mkdirSync(outDir, { recursive: true });

const percentile = (values: number[], p: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * p))] ?? NaN;
const ms = (value: number) => `${Math.round(value)} ms`;

const report = [];
/** One model reads both languages. */
const services = new Map<VoiceEngine, NeuralVoiceService>();
for (const language of languages) {
  const voice = args.voice ?? DEFAULT_NEURAL_VOICE[language];
  const spec = NEURAL_MODELS[(neuralVoice(voice) ?? fail(`Unknown voice ${voice}`)).model];
  if (!(await isModelInstalled(modelDir(voicesDir, spec), spec))) {
    const result = await downloadModel(modelDir(voicesDir, spec), spec);
    if (!result.ok) fail(result.error);
  }
  const engine = neuralVoice(voice)!.engine;
  const service = services.get(engine) ?? (await openVoice(voicesDir, voice));
  services.set(engine, service);
  const lines = LINES.filter((line) => line.language === language && (!args.only || line.id.includes(args.only)));
  // Loads the model, so the first line does not pay for it.
  await service.synthesize({ text: "Go.", language, voice });

  const heard: Heard[] = [];
  for (const line of lines) heard.push(await playLine(service, voice, language, line.text));

  const files = lines.map((line, i) => {
    writeWav(path.join(outDir, `${line.id}.wav`), heard[i]!.samples, heard[i]!.sampleRate);
    const file = path.join(outDir, `${line.id}.16k.wav`);
    writeWav(file, to16k(heard[i]!.samples, heard[i]!.sampleRate), 16000);
    return file;
  });
  const model = args["whisper-model"];
  const texts = model ? transcribe(bundledWhisper, model, language, files) : [];
  for (const file of files) fs.unlinkSync(file);

  const results = lines.map((line, i) => {
    const { samples: _samples, sampleRate: _rate, ...times } = heard[i]!;
    return { ...line, voice, ...times, ...(texts[i] !== undefined && { transcript: texts[i], ...wordErrors(line.heard, texts[i]!, language) }) };
  });
  report.push(...results);

  const sum = (key: "errors" | "words" | "numbers" | "numbersHeard") => results.reduce((total, r) => total + (r[key] ?? 0), 0);
  const first = heard.map((h) => h.firstWordMs);
  const gaps = heard.flatMap((h) => h.gapsMs);
  console.log(`\n${language}, ${voice}, ${lines.length} lines`);
  for (const r of results) {
    if (r.errors) console.log(`  ${r.id}  ${r.errors} word errors, ${r.numbersHeard}/${r.numbers} numbers\n    expected  ${r.heard}\n    heard     ${r.transcript}`);
  }
  if (model) console.log(`  word errors    ${((sum("errors") / sum("words")) * 100).toFixed(1)} %, numbers heard right ${sum("numbersHeard")} of ${sum("numbers")}`);
  console.log(`  first word     median ${ms(percentile(first, 0.5))}, 90th percentile ${ms(percentile(first, 0.9))}`);
  if (gaps.length) console.log(`  between pieces median ${ms(percentile(gaps, 0.5))}, 90th percentile ${ms(percentile(gaps, 0.9))}`);
  console.log(`  whole line     median ${ms(percentile(heard.map((h) => h.totalMs), 0.5))}`);
}
if (args.json) fs.writeFileSync(args.json, JSON.stringify(report, null, 2));
if (!args.out) fs.rmSync(outDir, { recursive: true });
process.exit(0);
