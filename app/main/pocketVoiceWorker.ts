/// <reference lib="esnext.float16" />
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { Tokenizer } from "@huggingface/tokenizers";
import type { Tensor, InferenceSession } from "onnxruntime-node";
import { neuralVoice, NEURAL_MODELS } from "../shared/neuralVoice";
import type { WorkerRequest, WorkerReply } from "./neuralVoiceProtocol";

interface Manifest {
  models: { flow_lm_main: string; flow_lm_flow: string; mimi_decoder: string };
  voices: Record<string, { file: string; offsets: number[] }>;
  mimi_states: { key: string; dtype: "float32" | "int64" | "bool"; shape: number[] }[];
  temperature: number;
  min_frames_before_eos: number;
  eos_threshold: number;
}

const port = process.parentPort;
const reply = (message: WorkerReply) => port.postMessage(message);
let ort: typeof import("onnxruntime-node");
let root: string;
let loaded: Awaited<ReturnType<typeof load>> | undefined;

async function load(id: string) {
  const voice = neuralVoice(id);
  if (voice?.engine !== "pocket") throw new Error("Unknown Pocket voice");
  const dir = path.join(root, NEURAL_MODELS[voice.model].id);
  const json = (file: string) => JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
  const half = (file: string) => {
    const bytes = fs.readFileSync(path.join(dir, file));
    return Float32Array.from(new Float16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2));
  };
  const manifest: Manifest = json("manifest.json");
  const tokenizer = new Tokenizer(json("tokenizer.json"), {});
  const table = half("text_embeddings.f16");
  const state = half(voice.stateFile);
  const { offsets } = Object.values(manifest.voices).find(v => v.file === voice.stateFile)!;
  const session = (file: string) => ort.InferenceSession.create(path.join(dir, file), {
    intraOpNumThreads: 2, interOpNumThreads: 1, executionProviders: ["cpu"],
  });
  const lm = await session(manifest.models.flow_lm_main);
  const flow = await session(manifest.models.flow_lm_flow);
  const decoder = await session(manifest.models.mimi_decoder);
  return { id, manifest, tokenizer, table, state, offsets, lm, flow, decoder };
}

async function select(id: string) {
  if (loaded?.id === id) return loaded;
  if (loaded) {
    await Promise.all([loaded.lm.release(), loaded.flow.release(), loaded.decoder.release()]);
    loaded = undefined;
  }
  loaded = await load(id);
  return loaded;
}

const floats = (data: Float32Array | number[], shape: number[]) => new ort.Tensor("float32", data, shape);
function carry(output: InferenceSession.ReturnType, state: Record<string, Tensor>) {
  for (const [key, tensor] of Object.entries(output)) if (key.startsWith("out_")) state[key.slice(4)] = tensor;
}

// Repeatable sampling keeps short cues consistent.
function sampler() {
  let seed = 42;
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) + 1) / 4294967297;
}

async function synthesize(id: number, voice: string, text: string) {
  const { manifest, tokenizer, table, state, offsets, lm, flow, decoder } = await select(voice);
  const random = sampler();
  for (const part of text.replace(/ *:/g, ",").split(/(?<=\.) /)) {
    if (!active.has(id)) return;
    const encoded = tokenizer.encode(part);
    // Unknown tokens use byte fallback, including the w in French watts.
    const ids = encoded.ids.flatMap((token, i) => token ? [token] : Array.from(Buffer.from(encoded.tokens[i]!), byte => byte + 4));
    const embeddings = new Float32Array(ids.length * 1024);
    ids.forEach((token, i) => embeddings.set(table.subarray(token * 1024, (token + 1) * 1024), i * 1024));

    const cache: Record<string, Tensor> = {};
    let start = 0;
    offsets.forEach((length, i) => {
      const end = start + length * 2048;
      cache["cache_" + i] = floats(state.subarray(start, end), [2, 1, length, 16, 64]);
      cache["offset_" + i] = new ort.Tensor("int64", [BigInt(length)], [1]);
      start = end;
    });
    const mimi: Record<string, Tensor> = {};
    manifest.mimi_states.forEach(({ dtype, shape, key }, i) => {
      const ArrayType = { float32: Float32Array, int64: BigInt64Array, bool: Uint8Array }[dtype];
      const data = new ArrayType(shape.reduce((x, y) => x * y, 1));
      if (key === "first" && data instanceof Uint8Array) data.fill(1);
      mimi["mimi_" + i] = new ort.Tensor(dtype, data, shape);
    });
    carry(await lm.run({ ...cache, sequence: floats([], [1, 0, 32]), text_embeddings: floats(embeddings, [1, ids.length, 1024]) }), cache);
    let sequence = floats(new Float32Array(32).fill(NaN), [1, 1, 32]);
    let end = Infinity;
    // One flow step and one decoder call per 80 ms frame.
    for (let k = 0; k < Math.ceil((ids.length / 3 + 2) * 12.5) && active.has(id); k++) {
      const result = await lm.run({ ...cache, sequence, text_embeddings: floats([], [1, 0, 1024]) });
      carry(result, cache);
      if (k >= manifest.min_frames_before_eos && Number(result.eos_logit!.data[0]) > manifest.eos_threshold) {
        end = Math.min(end, k + (part.split(" ").length <= 4 ? 5 : 3));
      }
      if (k >= end) break;
      const noise = Float32Array.from({ length: 32 }, () =>
        Math.sqrt(-2 * manifest.temperature * Math.log(random())) * Math.cos(2 * Math.PI * random()));
      const step = await flow.run({ c: result.conditioning!, x: floats(noise, [1, 32]), s: floats([0], [1, 1]), t: floats([1], [1, 1]) });
      const direction = step.flow_dir!.data as Float32Array;
      sequence = floats(noise.map((value, j) => value + direction[j]!), [1, 1, 32]);
      const output = await decoder.run({ ...mimi, latent: sequence });
      carry(output, mimi);
      if (active.has(id)) reply({ type: "chunk", id, samples: new Float32Array(output.audio!.data as Float32Array) });
    }
  }
}

const active = new Set<number>();
let queue = Promise.resolve();
port.on("message", ({ data }: { data: WorkerRequest }) => {
  if (data.type === "cancel") {
    active.delete(data.id);
    return;
  }
  if (data.type === "synthesize") active.add(data.id);
  queue = queue.then(async () => {
    try {
      if (data.type === "init") {
        const start = performance.now();
        ort = createRequire(import.meta.url)(data.addonPath);
        root = data.modelDir;
        await select(data.voice!);
        reply({ type: "ready", sampleRate: 24000, loadMs: performance.now() - start });
      } else if (active.has(data.id) && "voice" in data) {
        await synthesize(data.id, data.voice, data.text);
        if (active.delete(data.id)) reply({ type: "end", id: data.id });
      }
    } catch (error) {
      if (data.type === "init" || active.delete(data.id)) {
        reply({ type: "error", id: data.type === "init" ? undefined : data.id, message: error instanceof Error ? error.message : String(error) });
      }
    }
  });
});
