/**
 * Voice evaluation, step 3: plays each clip to the app's own recorder, inside Electron.
 *
 *   npx tsx scripts/hearing-eval/capture.ts --data <folder> --set dev [--windows 6]
 *
 * Chromium reads the clip as if it came from a microphone, so its echo cancellation, noise suppression and automatic
 * gain run for real, starting afresh with each recording as they do in the app, and VoiceRecorder
 * (app/renderer/src/race/recorder.ts) collects the samples. Real time: about 5 s per clip and per window.
 *
 * The whole clip is kept, at the 48 kHz the recorder saw, so that later steps can stop it when the rider would and
 * try other ways to prepare the sound. On Linux without a screen, run it under `xvfb-run -a`.
 *
 * Writes <data>/clips/<set>/captured/*.wav and captured.jsonl (times moved to the new file).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build } from "vite";
import { biquad, readWav, resample, writeWav } from "./audio";
import { CLIP_RATE as RATE, clipFile, manifestFile, readJsonl, writeJsonl, type Clip } from "./questions";

const { values: args } = parseArgs({ options: { data: { type: "string" }, set: { type: "string", default: "dev" }, windows: { type: "string", default: "6" } } });
if (!args.data) throw new Error("Give --data.");
const data = path.resolve(args.data);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

const work = path.join(data, "capture-page");
await build({
  configFile: false,
  logLevel: "error",
  build: {
    lib: { entry: path.join(root, "app/renderer/src/race/recorder.ts"), formats: ["iife"], name: "Recorder", fileName: () => "recorder.js" },
    outDir: work,
    minify: false,
  },
});
fs.writeFileSync(path.join(work, "page.html"), `<!doctype html><script src="recorder.js"></script>`);

const clips = readJsonl<Clip>(manifestFile(data, args.set, "mic"));
fs.mkdirSync(path.dirname(clipFile(data, args.set, "captured", { key: "x" })), { recursive: true });
const raw = (clip: Clip) => clipFile(data, args.set, "captured", clip).replace(/\.wav$/, ".f32");
const todo = clips.filter((c) => !fs.existsSync(clipFile(data, args.set, "captured", c)));

function runWindow(index: number, jobs: Clip[]): Promise<void> {
  const list = path.join(work, `jobs-${index}.json`);
  fs.writeFileSync(list, JSON.stringify(jobs.map((c) => ({ mic: clipFile(data, args.set!, "mic", c), out: raw(c) }))));
  const electron = path.join(root, "node_modules", "electron", "dist", process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron");
  const child = spawn(electron, ["--no-sandbox", path.join(here, "capture-window.cjs"), list, path.join(work, `mic-${index}.wav`), path.join(work, "page.html")], {
    stdio: ["ignore", "inherit", "ignore"],
  });
  return new Promise((resolve, reject) => child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`Electron window ${index} exited with ${code}`)))));
}

/**
 * Samples between the start of the captured sound and the same moment of the clip: the best match at 8 kHz, above the
 * hum of the trainer, which Chromium removes.
 */
function delay(mic: Float32Array, captured: Float32Array): { samples: number; match: number } {
  const voice = (x: Float32Array) => resample({ samples: biquad(biquad(x, RATE, "highpass", 500), RATE, "highpass", 500), rate: RATE }, 8000, 8);
  const [a, b] = [voice(mic), voice(captured)];
  let best = { samples: 0, match: -Infinity };
  for (let lag = -400; lag <= 4000; lag++) {
    let [ab, aa, bb] = [0, 0, 0];
    for (let i = Math.max(0, -lag); i < b.length && i + lag < a.length; i += 2) {
      ab += a[i + lag]! * b[i]!;
      aa += a[i + lag]! ** 2;
      bb += b[i]! ** 2;
    }
    const match = ab / Math.sqrt(aa * bb + 1e-12);
    if (match > best.match) best = { samples: lag * (RATE / 8000), match };
  }
  return best;
}

const windows = Math.min(Number(args.windows), todo.length);
await Promise.all(Array.from({ length: windows }, (_, w) => runWindow(w, todo.filter((_, i) => i % windows === w))));
for (const clip of todo) {
  const buf = fs.readFileSync(raw(clip));
  writeWav(clipFile(data, args.set, "captured", clip), new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4), RATE);
  fs.rmSync(raw(clip));
}

let weak = 0;
const lost: number[] = [];
const moved = clips.map((clip) => {
  if (clip.speechStart === undefined || clip.speechEnd === undefined) return clip;
  const { samples, match } = delay(readWav(clipFile(data, args.set!, "mic", clip)).samples, readWav(clipFile(data, args.set!, "captured", clip)).samples);
  if (match < 0.3) {
    weak++;
    console.warn(`${clip.key}: weak match (${match.toFixed(2)})`);
  }
  lost.push(samples / (RATE / 1000));
  return { ...clip, speechStart: clip.speechStart - samples, speechEnd: clip.speechEnd - samples, stopAt: clip.stopAt - samples };
});
writeJsonl(manifestFile(data, args.set, "captured"), moved);
lost.sort((a, b) => a - b);
console.log(`${clips.length} clips captured (${todo.length} new), ${weak} with a weak match. Start lost: median ${lost[lost.length >> 1]?.toFixed(0)} ms, up to ${lost.at(-1)?.toFixed(0)} ms.`);
