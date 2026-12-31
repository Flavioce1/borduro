import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { checkCoach } from "../app/main/coachCheck";
import { listModels } from "../app/main/directLlm";
import { NeuralVoiceService, type WorkerHandle } from "../app/main/neuralVoice";
import type { WorkerReply } from "../app/main/neuralVoiceProtocol";
import { checkSauceServer, parseSaucePayload } from "../app/main/rivalsClient";
import { checkServer } from "../app/main/serverCheck";
import { downloadModel, isModelInstalled, type FetchLike } from "../app/main/voiceModel";
import { cleanWhisperOutput, downloadWhisperModel } from "../app/main/whisper";
import { normalizeSettings } from "../app/shared/settings";
import { clusterRivals } from "../src/rivals/groups";
import { forSeeds, type Random } from "./fixtures/random";

let root = "";
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "borduro-fuzz-network-"));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** A host that serves these files badly: refusals, a Wi-Fi sign-in page, a range ignored, a cut or a damaged file. */
const badHost = (random: Random, files: ReadonlyMap<string, Uint8Array>): FetchLike => async (url, init) => {
  const file = files.get(url)!;
  const from = random.chance(0.2) ? 0 : Number(init?.headers?.Range?.match(/\d+/)?.[0] ?? 0);
  const body = file.slice(from);
  const trouble = random.int(0, 7);
  if (trouble === 0) throw new TypeError("fetch failed");
  if (trouble === 1) return new Response("", { status: random.pick([404, 429, 500, 503]) });
  if (trouble === 2) return new Response(`<html>${"x".repeat(random.int(0, 600))}`);
  if (trouble === 3 && body.length) body[random.int(0, body.length - 1)]! ^= 1;
  const end = trouble === 4 ? random.int(0, body.length) : body.length;
  let at = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at < end) controller.enqueue(body.slice(at, (at = Math.min(end, at + random.int(1, 300)))));
      else if (end < body.length && random.chance(0.7)) controller.error(new TypeError("terminated"));
      else controller.close();
    },
  });
  return new Response(stream, { status: from > 0 ? 206 : 200 });
};
const goodHost = (files: ReadonlyMap<string, Uint8Array>): FetchLike => async (url, init) => {
  const from = Number(init?.headers?.Range?.match(/\d+/)?.[0] ?? 0);
  return new Response(files.get(url)!.slice(from) as BodyInit, { status: from > 0 ? 206 : 200 });
};

describe("a model downloaded on a bad network", () => {
  it("is only installed whole, and the next attempt always repairs what the last one left", async () => {
    await forSeeds(25, async (random) => {
      const dir = path.join(root, `model-${random.seed}`);
      const contents = new Map<string, Uint8Array>();
      const files = ["model.onnx", "voices/one.f16"].map((name) => {
        const bytes = random.bytes(random.int(1, 1200));
        contents.set(`https://models.example/${name}`, bytes);
        return { name, size: bytes.length, sha256: sha256(bytes) };
      });
      const spec = { id: "m", baseUrl: "https://models.example/", files };
      const whole = () => files.every((file) => sha256(fs.readFileSync(path.join(dir, file.name))) === file.sha256);
      for (let i = random.int(1, 3); i > 0; i--) {
        const percents: number[] = [];
        const result = await downloadModel(dir, spec, { fetch: badHost(random, contents), attempts: random.int(1, 3), retryDelayMs: 0, onProgress: (p) => percents.push(p) });
        expect(await isModelInstalled(dir, spec)).toBe(result.ok);
        if (result.ok) expect(whole()).toBe(true);
        else expect(result.error).not.toBe("");
        expect(percents.every((p) => p >= 0 && p <= 100)).toBe(true);
      }
      // Two attempts: a piece left by a sign-in page is only found out once the file is complete.
      expect(await downloadModel(dir, spec, { fetch: goodHost(contents), attempts: 2, retryDelayMs: 0 })).toEqual({ ok: true });
      expect(whole()).toBe(true);
    });
  });

  it("is never left half written for the voice questions", async () => {
    await forSeeds(25, async (random) => {
      const dir = path.join(root, `speech-${random.seed}`);
      const bytes = random.bytes(random.int(1, 1200));
      const spec = { id: "base" as const, file: "speech.bin", url: "https://models.example/speech.bin", sha256: sha256(bytes), bytes: bytes.length };
      const result = await downloadWhisperModel(dir, spec, {
        fetchImpl: badHost(random, new Map([[spec.url, bytes]])) as typeof fetch, attempts: random.int(1, 3), retryDelayMs: 0,
      });
      expect(fs.readdirSync(path.join(dir, "models"))).toEqual(result.ok ? [spec.file] : []);
      if (result.ok) expect(sha256(fs.readFileSync(path.join(dir, "models", spec.file)))).toBe(spec.sha256);
    });
  });
});

describe("the natural voice", () => {
  /** A voice process that crashes, hangs, answers late, twice or for another sentence. */
  function badWorker(random: Random): WorkerHandle {
    let reply: (message: WorkerReply) => void = () => undefined;
    let exit: (code: number) => void = () => undefined;
    let running = true;
    const later = (act: () => void) => setTimeout(act, random.int(0, 30));
    const stop = (code: number) => {
      if (running) exit(code);
      running = false;
    };
    return {
      postMessage(message) {
        if (!running) return;
        const trouble = random.int(0, 9);
        if (trouble === 0) return; // Hangs.
        later(() => {
          if (trouble === 1) stop(139);
          else if (message.type === "init") reply(trouble === 2 ? { type: "error", message: "no model" } : { type: "ready", sampleRate: 24_000, loadMs: 1 });
          else if (message.type === "synthesize") {
            const { id } = message;
            if (random.chance(0.5)) reply({ type: "chunk", id: random.pick([id, 999]), samples: new Float32Array(2) });
            if (trouble === 2) reply({ type: "error", id, message: "unreadable sentence" });
            else for (let i = random.int(1, 2); i > 0; i--) reply({ type: "end", id });
          }
        });
      },
      onMessage: (callback) => (reply = callback),
      onExit: (callback) => (exit = callback),
      kill: () => void later(() => stop(0)),
    };
  }

  it("answers every sentence, spoken or not, whatever its process does", async () => {
    vi.useFakeTimers();
    await forSeeds(300, async (random) => {
      const voice = new NeuralVoiceService({
        modelDir: "voices", addonPath: "addon.node", isInstalled: async () => true, timeoutMs: 100, startTimeoutMs: 100,
        fork: () => {
          if (random.chance(0.05)) throw new Error("no such program");
          return badWorker(random);
        },
      });
      await voice.refresh();
      let waiting = 0;
      for (let i = random.int(1, 10); i > 0; i--) {
        const action = random.int(0, 9);
        if (action === 0) voice.resetEngine();
        else if (action === 1) voice.prepare();
        else if (action < 4) await vi.advanceTimersByTimeAsync(random.int(0, 120));
        else {
          const cancel = new AbortController();
          if (random.chance(0.2)) setTimeout(() => cancel.abort(), random.int(0, 60));
          waiting++;
          void voice.synthesize({ text: random.pick(["Go now.", "Hold 250 watts.", " "]), language: "en", voice: random.pick(["neural:M4", "neural:F1", "gone"]) }, () => undefined, cancel.signal).then((result) => {
            waiting--;
            if (!result.ok) expect(result.error).not.toBe("");
          });
        }
      }
      await vi.advanceTimersByTimeAsync(5000);
      expect(waiting).toBe(0);
      voice.dispose();
    });
  });
});

describe("the transcription of a voice question", () => {
  it("keeps the words, or nothing at all for silence", async () => {
    await forSeeds(2000, (random) => {
      const words = random.list(5, () => random.pick(["Est-ce que", " je peux", "attaquer ?", "250"]));
      const noise = () => random.pick(["", " ", "\n", "\r\n", "[00:00:00.000 --> 00:00:02.000] ", "[BLANK_AUDIO]", "(bruit)"]);
      const raw = noise() + words.map((word) => `${word} ${noise()}`).join("");
      expect(cleanWhisperOutput(raw)).toBe(words.join(" ").replace(/\s+/g, " ").trim());
    });
  });
});

describe("what the other programs answer", () => {
  const rider = (random: Random) => ({
    athleteId: random.int(1, 99),
    gap: random.int(-9000, 9000) / 10,
    gapDistance: random.int(-900, 900),
    ...(random.chance(0.2) && { watching: true, remaining: random.int(0, 40_000), remainingMetric: random.pick(["distance", "time"]), eventSubgroup: { distanceInMeters: 40_000, name: "Race" } }),
    state: { power: random.int(0, 900), heartrate: random.int(0, 200), cadence: random.int(0, 130), speed: random.int(0, 60), draft: random.int(0, 100), eventDistance: random.int(0, 40_000) },
    athlete: { weight: 70, ftp: 250, category: "B", racingScore: 400, sanitizedFullname: "A Rider", countryCode: random.pick([250, 826, 3, null]), team: "T" },
    stats: { power: { avg: 200, peaks: { 5: { avg: 700 }, 60: { avg: 400 }, 300: { avg: 300 } } }, hr: { avg: 150 } },
  });

  it("gives riders the race can use, however damaged one of them is", async () => {
    await forSeeds(400, (random) => {
      const riders = Array.from({ length: random.int(1, 8) }, () => rider(random));
      const at = random.int(0, riders.length - 1);
      // A value can only be one that JSON carries, and no program sends a field that breaks every object ("toString").
      const damaged = JSON.parse(JSON.stringify(random.damageValue(riders[at])) ?? "null", (key, value) => (key === "toString" ? undefined : value)) as unknown;
      const { nearby } = parseSaucePayload(riders.map((r, i) => (i === at ? damaged : r)));
      const intact = parseSaucePayload(riders.filter((_, i) => i !== at)).nearby;
      expect(nearby).toEqual(expect.arrayContaining(intact));
      expect(nearby.length).toBeLessThanOrEqual(intact.length + 1);
      for (const value of nearby.flatMap((r) => Object.values(r))) expect(["string", "number"]).toContain(typeof value);
      const { groupAhead, groupBehind } = clusterRivals(nearby);
      if (groupAhead) expect(groupAhead.gapS).toBeGreaterThan(0);
      if (groupBehind) expect(groupBehind.gapS).toBeLessThan(0);
    });
  });

  it("is told in a sentence when a check fails, and never as a wrong value", async () => {
    const settings = normalizeSettings({ anthropicKey: "k", grokKey: "k", openaiKey: "k", openaiModel: "m", localModel: "m" });
    await forSeeds(250, async (random) => {
      const expected = random.pick([
        { ok: true, remainingThisHour: 3, perHour: 120 },
        { data: [{ id: "one" }, { id: "two" }], models: [{ name: "one" }] },
        { choices: [{ message: { content: "Go." }, finish_reason: "stop" }] },
      ]);
      const body = random.chance(0.2) ? "<html>" : (JSON.stringify(random.damageValue(expected)) ?? "").replace(/[Uu]ndefined|object|NaN/g, "");
      const status = random.pick([200, 200, 200, 400, 401, 404, 429, 500]);
      vi.stubGlobal("fetch", async () => new Response(body, { status }));
      const messages = [(await checkServer("https://coach.example.com", "t")).message, (await checkSauceServer("http://127.0.0.1:1080")).message];
      for (const mode of ["anthropic", "grok", "openai", "local"] as const) {
        messages.push((await checkCoach({ ...settings, aiMode: mode })).message);
        for (const model of (await listModels(mode, settings)).models) expect(model).toEqual(expect.stringMatching(/./s));
      }
      for (const message of messages) {
        expect(message).toMatch(/\p{L}/u);
        expect(message).not.toMatch(/undefined|NaN|\[object/);
      }
    });
  });
});
