/**
 * Voice evaluation, step 2: puts the spoken questions in the sound of a race.
 *
 *   npx tsx scripts/hearing-eval/clips.ts --data <folder> --set dev --questions <file.json>
 *   npx tsx scripts/hearing-eval/clips.ts --data <folder> --set dev-nothing --noise-only 60
 *
 * Conditions, each seeded by the question's id (the same command always writes the same files):
 *   clean   the whole sentence in a quiet room;
 *   effort  the sentence cut by breaths and short pauses, faster, with an uneven level and a little room echo;
 *   race    effort, with a fan, a trainer's hum and heavy breathing, 10 dB signal-to-noise ratio (9 to 11);
 *   hard    the same at 3 to 5 dB.
 * `clean` and `race` cover every question; `effort` and `hard` a third of them (--every 1 for all);
 * --conditions clean,race makes only those.
 * The ratio compares the level of the speech, pauses left out, with the fan and the trainer in 100 Hz to 8 kHz;
 * breaths come on top, between the words. With --noise-only, clips hold no speech at all: a quiet room, the fan and
 * the trainer, heavy breathing, coughs, keys.
 *
 * Needs step 1, and real recordings of breathing, vacuum cleaners, engines and so on as <data>/noise/esc50-wav/
 * <category>-*.wav. They come from ESC-50 (K. J. Piczak, CC BY-NC): for local measurement only, never committed.
 *
 * Writes <data>/clips/<set>/mic/<id>.<condition>.wav (48 kHz, what the microphone hears) and mic.jsonl.
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { activeRms, biquad, concat, dbToGain, loop, mixInto, readWav, resample, rms, Rng, speechBand, writeWav } from "./audio";
import { CLIP_RATE as RATE, clipFile, loadQuestions, manifestFile, writeJsonl, type Clip } from "./questions";

const { values: args } = parseArgs({
  options: {
    data: { type: "string" },
    set: { type: "string", default: "dev" },
    questions: { type: "string" },
    conditions: { type: "string", default: "clean,effort,race,hard" },
    every: { type: "string", default: "3" },
    "noise-only": { type: "string" },
  },
});
if (!args.data || (!args.questions && !args["noise-only"])) throw new Error("Give --data, and --questions or --noise-only.");
const data = args.data;
const seconds = (s: number) => Math.round(s * RATE);

const noiseDir = path.join(data, "noise", "esc50-wav");
const noiseFiles = fs.readdirSync(noiseDir).sort();
const recordings = new Map<string, Float32Array>();
/** A real recording of this category. The held-out set gets other files than the tuning set. */
function recording(category: string, rng: Rng): Float32Array {
  const files = noiseFiles.filter((f) => f.startsWith(`${category}-`)).filter((_, i) => (i % 3 === 0) === args.set.startsWith("heldout"));
  const file = rng.pick(files);
  let sound = recordings.get(file);
  if (!sound) {
    const x = resample(readWav(path.join(noiseDir, file)), RATE);
    // ESC-50 pads its short recordings with digital silence.
    let end = x.length;
    while (end > RATE / 2 && Math.abs(x[end - 1]!) < 1e-5) end--;
    sound = x.slice(0, end);
    recordings.set(file, sound);
  }
  return sound;
}

/** Scales a sound to a level (dBFS, RMS in the speech band). */
const atLevel = (x: Float32Array, db: number) => {
  const gain = dbToGain(db) / Math.max(1e-6, rms(speechBand(x, RATE)));
  return x.map((s) => s * gain);
};

function whiteNoise(length: number, rng: Rng): Float32Array {
  return Float32Array.from({ length }, () => rng.normal());
}

/** A fan: a real vacuum cleaner half of the time, else air noise falling with frequency over the beat of the blades. */
function fan(length: number, rng: Rng): Float32Array {
  if (rng.next() < 0.5) return loop(recording("vacuum_cleaner", rng), length, RATE, rng);
  const air = whiteNoise(length, rng);
  const out = biquad(air, RATE, "lowpass", rng.between(300, 900)).map((s, i) => s + 0.06 * air[i]!);
  const blades = rng.between(60, 140);
  for (let k = 1; k <= 4; k++) {
    const phase = rng.between(0, 6.28);
    for (let i = 0; i < length; i++) out[i]! += (0.08 / k) * Math.sin((2 * Math.PI * blades * k * i) / RATE + phase);
  }
  return out;
}

/** A trainer: a real machine a third of the time, else a buzz with its harmonics, swelling with each pedal stroke. */
function trainer(length: number, rng: Rng): Float32Array {
  if (rng.next() < 0.34) return loop(recording(rng.pick(["washing_machine", "engine"]), rng), length, RATE, rng);
  const out = new Float32Array(length);
  const hz = rng.between(35, 110);
  const strokes = (rng.between(80, 100) / 60) * 2;
  const belt = biquad(biquad(whiteNoise(length, rng), RATE, "highpass", 500), RATE, "lowpass", 3000);
  for (let k = 1; k <= 24; k++) {
    const phase = rng.between(0, 6.28);
    const level = rng.between(0.4, 1) / k ** 0.8;
    for (let i = 0; i < length; i++) out[i]! += level * Math.sin((2 * Math.PI * hz * k * i) / RATE + phase + 0.6 * Math.sin((2 * Math.PI * 0.7 * i) / RATE));
  }
  return out.map((s, i) => (s * 0.35 + belt[i]! * 0.4) * (1 + 0.35 * Math.sin((2 * Math.PI * strokes * i) / RATE)));
}

/** Fan and trainer together at one level in the speech band, neither more than 6 dB above the other. */
function machines(length: number, db: number, rng: Rng): Float32Array {
  const out = atLevel(fan(length, rng), 0);
  mixInto(out, atLevel(trainer(length, rng), rng.between(-6, 6)), 0);
  return atLevel(out, db);
}

/** One breath of `length` samples cut around a loud moment of a real recording. */
function breath(length: number, db: number, rng: Rng): Float32Array {
  const source = recording("breathing", rng);
  const frame = seconds(0.05);
  let best = { at: 0, level: 0 };
  for (let tries = 0; tries < 12; tries++) {
    const at = rng.int(Math.max(1, source.length - length));
    const level = rms(source, at, Math.min(source.length, at + length));
    if (level > best.level) best = { at, level };
  }
  const cut = source.slice(best.at, best.at + length);
  const fade = Math.min(frame, cut.length >> 2);
  for (let i = 0; i < fade; i++) {
    cut[i]! *= i / fade;
    cut[cut.length - 1 - i]! *= i / fade;
  }
  return atLevel(cut, db);
}

/** A small room: four short echoes fed back, 10 dB below the voice. */
function room(x: Float32Array, rng: Rng): Float32Array {
  const out = x.slice();
  const decay = rng.between(0.25, 0.45);
  for (const ms of [29.7, 37.1, 41.1, 43.7]) {
    const lag = seconds((ms * rng.between(0.8, 1.2)) / 1000);
    const back = 10 ** ((-3 * lag) / RATE / decay);
    const line = new Float32Array(x.length);
    for (let i = lag; i < x.length; i++) {
      line[i] = x[i - lag]! + back * line[i - lag]!;
      out[i]! += line[i]! * 0.12;
    }
  }
  return out;
}

const quietRoom = (length: number, rng: Rng) => atLevel(biquad(whiteNoise(length, rng), RATE, "lowpass", 1500), rng.between(-72, -62));

const clips: Clip[] = [];
const outDir = path.dirname(clipFile(data, args.set, "mic", { key: "x" }));
fs.mkdirSync(outDir, { recursive: true });
function save(clip: Clip, sound: Float32Array): void {
  let peak = 0;
  for (const s of sound) peak = Math.max(peak, Math.abs(s));
  writeWav(clipFile(data, args.set, "mic", clip), peak > 0.95 ? sound.map((s) => (s * 0.95) / peak) : sound, RATE);
  clips.push(clip);
}

if (args.questions) {
  const every = Number(args.every);
  const speechDir = path.join(data, "speech", args.set);
  loadQuestions(args.questions).forEach((q, index) => {
    const meta = JSON.parse(fs.readFileSync(path.join(speechDir, `${q.id}.json`), "utf8")) as { voice: string; parts: number };
    const read = (name: string) => readWav(path.join(speechDir, `${q.id}.${name}.wav`)).samples;
    for (const condition of args.conditions.split(",")) {
      if ((condition === "effort" || condition === "hard") && index % every !== 0) continue;
      const rng = new Rng(`${args.set}:${q.id}:${condition}`);
      const lead = seconds(rng.between(0.25, 0.9));
      const level = rng.between(-34, -26);
      const breathLevel = level - { clean: 0, effort: rng.between(9, 15), race: rng.between(6, 12), hard: rng.between(4, 8) }[condition]!;
      const pieces: Float32Array[] = [];
      const breaths: { at: number; length: number }[] = [];
      let at = lead;
      if (condition === "clean") {
        pieces.push(read("full"));
        at += pieces[0]!.length;
      } else {
        breaths.push({ at: 0, length: Math.max(seconds(0.15), lead - seconds(rng.between(0.03, 0.12))) });
        for (let i = 0; i < meta.parts; i++) {
          if (i > 0) {
            const gap = seconds(rng.between(0.2, 0.55));
            breaths.push({ at: at + seconds(0.04), length: gap - seconds(0.07) });
            pieces.push(new Float32Array(gap));
            at += gap;
          }
          const part = read(`part${i}`);
          const gain = dbToGain(rng.between(-26, -22)) / activeRms(part, RATE);
          const fall = rng.between(0, 5);
          pieces.push(part.map((s, n) => s * gain * dbToGain((-fall * n) / part.length)));
          at += part.length;
        }
      }
      const speech = concat(pieces);
      const length = lead + speech.length + seconds(1.2);
      const voiceTrack = new Float32Array(length);
      mixInto(voiceTrack, speech, lead, dbToGain(level) / activeRms(speechBand(speech, RATE), RATE));
      const sound = condition === "clean" ? voiceTrack : room(voiceTrack, rng);
      mixInto(sound, quietRoom(length, rng), 0);
      if (condition !== "clean") {
        breaths.push({ at: at + seconds(rng.between(0.05, 0.25)), length: seconds(rng.between(0.4, 0.8)) });
        for (const b of breaths) mixInto(sound, breath(b.length, breathLevel + rng.between(-3, 3), rng), b.at);
      }
      if (condition === "race" || condition === "hard") mixInto(sound, machines(length, level - (condition === "race" ? rng.between(9, 11) : rng.between(3, 5)), rng), 0);
      save({ key: `${q.id}.${condition}`, id: q.id, lang: q.lang, condition, voice: meta.voice, speechStart: lead, speechEnd: at, stopAt: at + seconds(rng.between(0, 0.6)) }, sound);
    }
  });
}

for (let n = 0; n < Number(args["noise-only"] ?? 0); n++) {
  const rng = new Rng(`${args.set}:nothing:${n}`);
  const kind = ["quiet", "machines", "machines", "breathing", "breathing", "breathing", "breathing", "cough", "keys", "quiet-breath"][n % 10]!;
  const length = seconds(rng.between(1, 7));
  const sound = quietRoom(length, rng);
  if (kind === "machines" || kind === "breathing") mixInto(sound, machines(length, rng.between(-46, -34), rng), 0);
  if (kind === "breathing" || kind === "quiet-breath") {
    for (let at = seconds(rng.between(0, 0.6)); at < length; ) {
      const b = breath(seconds(rng.between(0.4, 0.9)), rng.between(-42, -32), rng);
      mixInto(sound, b, at);
      at += b.length + seconds(rng.between(0.2, 0.9));
    }
  }
  const event = kind === "cough" ? "coughing" : kind === "keys" ? rng.pick(["mouse_click", "keyboard_typing", "footsteps", "drinking_sipping"]) : undefined;
  if (event) mixInto(sound, atLevel(recording(event, rng), rng.between(-40, -30)), 0);
  const id = `nothing-${String(n).padStart(3, "0")}`;
  save({ key: `${id}.${kind}`, id, lang: n % 2 === 0 ? "fr" : "en", condition: `nothing-${kind}`, voice: "none", stopAt: length }, sound);
}

const manifest = manifestFile(data, args.set, "mic");
writeJsonl(manifest, clips);
console.log(`${clips.length} clips, ${(clips.reduce((s, c) => s + c.stopAt, 0) / RATE / 60).toFixed(1)} min, listed in ${manifest}`);
