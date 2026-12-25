/**
 * Turns a recording into text the way one configuration of configs.ts asks. The app's own code does what the app does:
 * encodeWav16k, whisperArgs and cleanWhisperOutput. Used by transcribe.ts and speed.ts.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import { cleanWhisperOutput, whisperArgs } from "../../app/main/whisper";
import { encodeWav16k } from "../../app/renderer/src/race/recorder";
import { biquad, concat, dbToGain, readWav, resample, rms } from "./audio";
import { CONFIGS, PRIMES, type Config, type Front } from "./configs";
import { digits, editDistance, normalize } from "./words";
import { CLIP_RATE as RATE } from "./questions";

const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..", "..");
const binary = path.join(root, "resources", "whisper", `${process.platform}-${process.arch}`, process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli");

const BUFFER = 4096;
/** Time between a sound and the moment the recorder's callback could have it, besides the buffer being filled. */
const INPUT_LATENCY = Math.round(RATE * 0.02);

/** Silence between the sentence played before the question and the recording. */
const PRIME_GAP = Math.round(RATE * 0.3);
/** Takes the words of the sentence played first out of a transcript: the cut whose left side resembles it most. */
function withoutPrime(text: string, spoken: string): string {
  const words = text.split(/\s+/).filter(Boolean);
  const heard = words.map((w) => normalize(w));
  const target = normalize(spoken);
  let best = { cut: 0, distance: Infinity };
  for (let cut = 0; cut <= Math.min(words.length, target.length * 2); cut++) {
    const distance = editDistance(target, digits(heard.slice(0, cut).flat()));
    if (distance < best.distance) best = { cut, distance };
  }
  // Nothing like it at the start: the recogniser skipped it.
  return best.distance > target.length * 0.7 ? text : words.slice(best.cut).join(" ");
}

function prepare(samples: Float32Array, stopAt: number, front: Front, prime?: Float32Array): Uint8Array {
  const heard = stopAt - INPUT_LATENCY + Math.round(((front.tailMs ?? 0) / 1000) * RATE);
  let x: Float32Array = samples.slice(0, Math.max(0, Math.min(Math.floor(samples.length / BUFFER), Math.floor(heard / BUFFER)) * BUFFER));
  if (front.highpass) x = biquad(x, RATE, "highpass", front.highpass);
  if (front.normalizeDb !== undefined) {
    const frame = RATE / 50;
    let loudest = 0;
    for (let i = 0; i + frame <= x.length; i += frame) loudest = Math.max(loudest, rms(x, i, i + frame));
    const gain = Math.min(dbToGain(30), dbToGain(front.normalizeDb) / Math.max(1e-5, loudest));
    x = x.map((s) => s * gain);
  }
  if (front.padStartMs || front.padEndMs) {
    const start = Math.round(((front.padStartMs ?? 0) / 1000) * RATE);
    const padded = new Float32Array(start + x.length + Math.round(((front.padEndMs ?? 0) / 1000) * RATE));
    padded.set(x, start);
    x = padded;
  }
  if (prime) x = concat([prime, new Float32Array(PRIME_GAP), x]);
  if (front.resampler === "sinc") return encodeWav16k(resample({ samples: x, rate: RATE }, 16_000, 16), 16_000);
  if (front.resampler === "linear") return encodeWav16k(Float32Array.from({ length: Math.round(x.length / 3) }, (_, i) => x[i * 3]!), 16_000);
  return encodeWav16k(x, RATE);
}

interface Decoder {
  createStream(): { acceptWaveform(sound: { sampleRate: number; samples: Float32Array }): void };
  decode(stream: unknown): void;
  getResult(stream: unknown): { text: string; tokens: string[]; timestamps: number[] };
}
export interface Heard {
  transcript: string;
  raw: string;
  /** Time spent recognising, in milliseconds (for whisper-cli: the whole process, as in the app). */
  ms: number;
  /** Mean log-probability of the tokens, and the least likely one (whisper only). */
  logprob?: number;
  minProb?: number;
  /** Length of the sound given to the recogniser. */
  seconds: number;
}

/** A configuration ready to use: loads the model of the engines that keep it in memory. */
export function recognizer(name: string, data: string, threads: number) {
  const found = CONFIGS[name];
  if (!found) throw new Error(`Unknown configuration ${name}: ${Object.keys(CONFIGS).join(", ")}`);
  const config: Config = found;
  const front = config.front ?? {};
  const tmp = fs.mkdtempSync(path.join(data, "tmp-"));
  process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
  let count = 0;
  const primes = new Map<string, Float32Array>();
  function primeSound(lang: "en" | "fr"): Float32Array | undefined {
    if (!front.prime) return undefined;
    const file = path.join(data, "primes", `${front.prime}-${lang}.wav`);
    if (!primes.has(file)) primes.set(file, readWav(file).samples);
    return primes.get(file);
  }

  const decoders = new Map<string, Decoder>();
  function decoder(lang: string): Decoder {
    const known = decoders.get(config.engine === "canary" ? lang : "all");
    if (known) return known;
    const { OfflineRecognizer } = createRequire(import.meta.url)("sherpa-onnx-node") as { OfflineRecognizer: new (config: unknown) => Decoder };
    const file = (name: string) => path.join(data, "asr", config.model!, name);
    const model =
      config.engine === "canary"
        ? { canary: { encoder: file("encoder.int8.onnx"), decoder: file("decoder.int8.onnx"), srcLang: lang, tgtLang: lang, usePnc: 1 } }
        : { transducer: { encoder: file(fs.existsSync(file("encoder.int4.onnx")) ? "encoder.int4.onnx" : "encoder.int8.onnx"), decoder: file("decoder.int8.onnx"), joiner: file("joiner.int8.onnx") }, modelType: "nemo_transducer" };
    const made = new OfflineRecognizer({
      featConfig: { sampleRate: 16_000, featureDim: 80 },
      modelConfig: { ...model, tokens: file("tokens.txt"), numThreads: threads, provider: "cpu", debug: 0 },
    });
    decoders.set(config.engine === "canary" ? lang : "all", made);
    return made;
  }

  /** Runs whisper-cli as the app does. */
  async function whisper(wav: string, lang: "en" | "fr") {
    const model = path.join(data, "models", config.model ?? "ggml-base-q5_1.bin");
    // -ls only writes the probability of each token beside the WAV: it changes nothing in the decoding.
    const cli = [...whisperArgs(model, wav, lang, threads), ...(config.args?.(lang, data) ?? []), "-ls"];
    const started = performance.now();
    const { stdout } = await run(binary, cli, { maxBuffer: 1 << 20 });
    const ms = Math.round(performance.now() - started);
    const probs = fs
      .readFileSync(`${wav}.score.txt`, "utf8")
      .split("\n")
      .map((line) => line.split("\t"))
      .filter(([token, p]) => p && !token!.startsWith("[_") && !token!.startsWith("<|"))
      .map(([, p]) => Number(p));
    fs.rmSync(`${wav}.score.txt`, { force: true });
    const mean = probs.reduce((s, p) => s + Math.log(Math.max(1e-6, p)), 0) / Math.max(1, probs.length);
    return { transcript: cleanWhisperOutput(stdout), raw: stdout.trim(), ms, logprob: Number(mean.toFixed(3)), minProb: Number(Math.min(1, ...probs).toFixed(3)) };
  }

  function other(wav: string, lang: string, from: number) {
    const recognizer = decoder(lang);
    const samples = readWav(wav).samples;
    const started = performance.now();
    const stream = recognizer.createStream();
    stream.acceptWaveform({ sampleRate: 16_000, samples });
    recognizer.decode(stream);
    const { text, tokens, timestamps } = recognizer.getResult(stream);
    const kept = from > 0 ? tokens.filter((_, i) => timestamps[i]! >= from).join("").replace(/^[\s.,?!]+/, "") : text;
    return { transcript: cleanWhisperOutput(kept), raw: text, ms: Math.round(performance.now() - started) };
  }

  /** `samples`: a clip at 48 kHz; `stopAt`: when the rider presses the key. */
  return async (samples: Float32Array, stopAt: number, lang: "en" | "fr"): Promise<Heard> => {
    const prime = primeSound(lang);
    const bytes = prepare(samples, stopAt, front, prime);
    const wav = path.join(tmp, `${count++}.wav`);
    fs.writeFileSync(wav, bytes);
    const heard = config.engine ? other(wav, lang, prime ? (prime.length + PRIME_GAP) / RATE - 0.1 : 0) : await whisper(wav, lang);
    if (front.prime && !config.engine) heard.transcript = cleanWhisperOutput(withoutPrime(heard.transcript, PRIMES[front.prime][lang]));
    fs.rmSync(wav, { force: true });
    return { ...heard, seconds: Number(((bytes.length - 44) / 32_000).toFixed(2)) };
  };
}
