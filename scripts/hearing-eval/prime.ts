/**
 * Voice evaluation, optional: speaks the sentences some configurations play before each question (PRIMES in
 * configs.ts), with a voice that asks no question.
 *
 *   npx tsx scripts/hearing-eval/prime.ts --data <folder>
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { activeRms, dbToGain, writeWav } from "./audio";
import { PRIMES } from "./configs";
import { CLIP_RATE } from "./questions";
import { PRIME_VOICE, speak } from "./voices";

const { values: args } = parseArgs({ options: { data: { type: "string" } } });
if (!args.data) throw new Error("Give --data.");
const outDir = path.join(args.data, "primes");
fs.mkdirSync(outDir, { recursive: true });
for (const [name, texts] of Object.entries(PRIMES)) {
  for (const lang of ["en", "fr"] as const) {
    // The voice never says a sentence twice the same way: one already spoken stays, so that results keep their meaning.
    if (fs.existsSync(path.join(outDir, `${name}-${lang}.wav`))) continue;
    const sound = speak(args.data, PRIME_VOICE, lang, texts[lang], 1.15);
    const gain = dbToGain(-20) / activeRms(sound, CLIP_RATE);
    writeWav(path.join(outDir, `${name}-${lang}.wav`), sound.map((s) => s * gain), CLIP_RATE);
    console.log(`${name}-${lang}: ${(sound.length / CLIP_RATE).toFixed(2)} s`);
  }
}
