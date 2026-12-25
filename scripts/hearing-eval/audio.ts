/** Audio helpers shared by the hearing-eval scripts: seeded randomness, WAV files, resampling, levels. Offline quality, not speed. */
import fs from "node:fs";

/** Seeded random numbers (mulberry32 on an FNV-1a hash): the same key always gives the same clip. */
export class Rng {
  private state: number;
  constructor(key: string) {
    let h = 0x811c9dc5;
    for (const c of key) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193);
    this.state = h >>> 0;
  }
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  between(min: number, max: number): number {
    return min + (max - min) * this.next();
  }
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
  pick<T>(list: readonly T[]): T {
    return list[this.int(list.length)]!;
  }
  normal(): number {
    return Math.sqrt(-2 * Math.log(1 - this.next())) * Math.cos(2 * Math.PI * this.next());
  }
}

export interface Sound {
  samples: Float32Array;
  rate: number;
}

/** Reads a PCM WAV (16, 24 or 32 bits, or 32-bit float), mixed down to mono. */
export function readWav(file: string): Sound {
  const buf = fs.readFileSync(file);
  if (buf.toString("latin1", 0, 4) !== "RIFF") throw new Error(`Not a WAV file: ${file}`);
  let at = 12;
  let format = { tag: 1, channels: 1, rate: 0, bits: 16 };
  while (at + 8 <= buf.length) {
    const id = buf.toString("latin1", at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === "fmt ") {
      const tag = buf.readUInt16LE(body);
      format = {
        tag: tag === 0xfffe ? buf.readUInt16LE(body + 24) : tag,
        channels: buf.readUInt16LE(body + 2),
        rate: buf.readUInt32LE(body + 4),
        bits: buf.readUInt16LE(body + 14),
      };
    } else if (id === "data") {
      const { tag, channels, rate, bits } = format;
      const width = bits / 8;
      const frames = Math.floor(Math.min(size, buf.length - body) / (width * channels));
      const samples = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) {
          const p = body + (i * channels + c) * width;
          sum += tag === 3 ? buf.readFloatLE(p) : buf.readIntLE(p, width) / 2 ** (bits - 1);
        }
        samples[i] = sum / channels;
      }
      return { samples, rate };
    }
    at = body + size + (size % 2);
  }
  throw new Error(`No audio in ${file}`);
}

/** Writes a 16-bit mono WAV. */
export function writeWav(file: string, samples: Float32Array, rate: number): void {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write("RIFF", 0, "latin1");
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write("WAVEfmt ", 8, "latin1");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "latin1");
  buf.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), 44 + i * 2));
  fs.writeFileSync(file, buf);
}

/** Windowed-sinc resampler with a wide kernel: no audible aliasing, used to prepare the clips (not the app's own). */
export function resample({ samples, rate }: Sound, to: number, halfZeros = 32): Float32Array {
  if (rate === to) return samples;
  const ratio = rate / to;
  const cutoff = Math.min(1, to / rate) * 0.96;
  const half = Math.ceil(halfZeros / cutoff);
  const steps = 512;
  const table = new Float64Array(half * steps + 2);
  for (let i = 0; i < table.length; i++) {
    const x = i / steps;
    const window = x < half ? 0.42 + 0.5 * Math.cos((Math.PI * x) / half) + 0.08 * Math.cos((2 * Math.PI * x) / half) : 0;
    table[i] = window * (x === 0 ? cutoff : Math.sin(Math.PI * cutoff * x) / (Math.PI * x));
  }
  const out = new Float32Array(Math.max(1, Math.round(samples.length / ratio)));
  for (let i = 0; i < out.length; i++) {
    const pos = i * ratio;
    let sum = 0;
    for (let k = Math.max(0, Math.ceil(pos - half)); k <= Math.min(samples.length - 1, Math.floor(pos + half)); k++) {
      const d = Math.abs(pos - k) * steps;
      const n = Math.floor(d);
      sum += samples[k]! * (table[n]! + (table[n + 1]! - table[n]!) * (d - n));
    }
    out[i] = sum;
  }
  return out;
}

export const dbToGain = (db: number) => 10 ** (db / 20);
export const gainToDb = (gain: number) => 20 * Math.log10(gain + 1e-9);

export function rms(x: Float32Array, from = 0, to = x.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += x[i]! * x[i]!;
  return Math.sqrt(sum / Math.max(1, to - from));
}

/** Second-order high-pass or low-pass (Butterworth), as an RBJ biquad. */
export function biquad(x: Float32Array, rate: number, type: "highpass" | "lowpass", hz: number): Float32Array {
  const w = (2 * Math.PI * hz) / rate;
  const alpha = Math.sin(w) / Math.SQRT2;
  const cos = Math.cos(w);
  const a0 = 1 + alpha;
  const b1 = type === "highpass" ? -(1 + cos) / a0 : (1 - cos) / a0;
  const b0 = Math.abs(b1) / 2;
  const a1 = (-2 * cos) / a0;
  const a2 = (1 - alpha) / a0;
  const out = new Float32Array(x.length);
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let i = 0; i < x.length; i++) {
    const y = b0 * x[i]! + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    [x2, x1, y2, y1] = [x1, x[i]!, y1, y];
    out[i] = y;
  }
  return out;
}

/** The band whisper hears (100 Hz to 8 kHz): signal-to-noise ratios are given in it. */
export const speechBand = (x: Float32Array, rate: number) => {
  const high = biquad(x, rate, "highpass", 100);
  return biquad(biquad(high, rate, "lowpass", 7900), rate, "lowpass", 7900);
};

/** Level of the frames that hold sound: the pauses between words do not count. */
export function activeRms(x: Float32Array, rate: number): number {
  const frame = Math.round(rate * 0.02);
  const levels: number[] = [];
  for (let i = 0; i + frame <= x.length; i += frame) levels.push(rms(x, i, i + frame));
  const floor = Math.max(...levels, 1e-9) * dbToGain(-30);
  const active = levels.filter((l) => l > floor);
  return Math.sqrt(active.reduce((s, l) => s + l * l, 0) / Math.max(1, active.length));
}

/** Removes the silence before the first word and after the last one. */
export function trimSilence(x: Float32Array, rate: number, belowPeakDb = -42): Float32Array {
  const frame = Math.round(rate * 0.005);
  let peak = 0;
  for (const s of x) peak = Math.max(peak, Math.abs(s));
  const floor = peak * dbToGain(belowPeakDb);
  const loud = (i: number) => rms(x, i * frame, Math.min(x.length, (i + 1) * frame)) > floor;
  const frames = Math.floor(x.length / frame);
  let first = 0;
  while (first < frames && !loud(first)) first++;
  let last = frames - 1;
  while (last > first && !loud(last)) last--;
  return x.slice(first * frame, Math.min(x.length, (last + 1) * frame));
}

export function concat(parts: readonly Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Adds `x` times `gain` into `target` from sample `at`. */
export function mixInto(target: Float32Array, x: Float32Array, at: number, gain = 1): void {
  for (let i = Math.max(0, -at); i < x.length && at + i < target.length; i++) target[at + i]! += x[i]! * gain;
}

/** `length` samples of `x` from a random point, looped with a 50 ms cross-fade. */
export function loop(x: Float32Array, length: number, rate: number, rng: Rng): Float32Array {
  const fade = Math.min(Math.round(rate * 0.05), Math.floor(x.length / 4));
  const body = x.length - fade;
  const looped = x.slice(0, body);
  for (let i = 0; i < fade; i++) looped[i] = x[i]! * (i / fade) + x[body + i]! * (1 - i / fade);
  const start = rng.int(body);
  return Float32Array.from({ length }, (_, i) => looped[(start + i) % body]!);
}
