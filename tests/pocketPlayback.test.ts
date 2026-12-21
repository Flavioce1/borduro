import { expect, it, vi } from "vitest";
import { preparePcmStream } from "../app/renderer/src/race/pcmPlayer";
import { pocketTrim } from "../app/renderer/src/race/pocketTrim";
import { SpeechQueue, type SpeechEngine } from "../app/renderer/src/race/speechQueue";

const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const audio = () => new Float32Array(1920).fill(0.1);

it("trims only the lead, keeping 30 ms across frames at the -40 dBFS onset", () => {
  const trim = pocketTrim();
  expect(trim(new Float32Array(1920).fill(0.009))).toBeUndefined();
  const first = trim(audio().fill(0, 0, 240))!;
  expect(first).toHaveLength(1920 + 480);
  expect(first[0]).toBeCloseTo(0.009);
  expect(first[720]).toBeCloseTo(0.1);
  expect(trim(new Float32Array(1920))).toHaveLength(1920);
});

function player() {
  const streams: { chunk(samples: Float32Array): void; end(error?: string): void; cancel: ReturnType<typeof vi.fn> }[] = [];
  const sources: { at: number; stop: ReturnType<typeof vi.fn>; onended(): void }[] = [];
  const clock = {
    currentTime: 1,
    createBuffer: (_channels: number, size: number, rate: number) => ({ duration: size / rate, copyToChannel() {} }),
    createBufferSource() {
      const source = { at: 0, stop: vi.fn(), connect() {}, disconnect() {}, onended() {}, start(at: number) { this.at = at; } };
      sources.push(source);
      return source;
    },
  };
  const primary: SpeechEngine = {
    prepare: (_text, signal) => preparePcmStream((chunk, end) => {
      const cancel = vi.fn();
      streams.push({ chunk, end, cancel });
      return cancel;
    }, signal, () => clock as unknown as AudioContext),
  };
  const spoken: string[] = [];
  const fallback: SpeechEngine = { prepare: async text => () => {
    spoken.push(text);
    return { done: Promise.resolve(), stop() {} };
  } };
  const queue = new SpeechQueue({ engines: () => ({ primary, fallback }) });
  queue.speak(["One", "Two"]);
  return { queue, sources, streams, spoken };
}

it("prebuffers, schedules on the audio clock and waits for the last source before playing lookahead", async () => {
  const { queue, sources, streams } = player();
  await flush();
  const first = streams[0]!;
  first.chunk(audio().fill(0, 0, 1680));
  await flush();
  expect(sources).toHaveLength(0);
  first.chunk(audio());
  await flush();
  first.chunk(audio());
  first.end();
  streams[1]!.chunk(audio());
  streams[1]!.end();
  expect(sources).toHaveLength(3);
  expect(sources[0]!.at).toBeCloseTo(1.01);
  expect(sources[1]!.at).toBeCloseTo(1.05);
  expect(sources[2]!.at).toBeCloseTo(1.13);
  sources[0]!.onended();
  sources[1]!.onended();
  await flush();
  expect(sources).toHaveLength(3);
  sources[2]!.onended();
  await flush();
  expect(sources).toHaveLength(4);
  sources[3]!.onended();
  await flush();
  expect(queue.speaking).toBe(false);
});

it("stops scheduled audio and cancels both active and queued synthesis", async () => {
  const { queue, streams, sources } = player();
  await flush();
  streams[0]!.chunk(audio());
  await flush();
  streams[0]!.chunk(audio());
  queue.stop();
  streams[0]!.chunk(audio());
  expect(sources).toHaveLength(2);
  expect(streams).toHaveLength(2);
  for (const stream of streams) expect(stream.cancel).toHaveBeenCalledOnce();
  for (const source of sources) expect(source.stop).toHaveBeenCalledOnce();
});

it("falls back on the same piece before playback", async () => {
  const { streams, spoken } = player();
  await flush();
  streams[0]!.chunk(new Float32Array(1920));
  streams[0]!.end("failed");
  await flush();
  expect(spoken).toEqual(["One", "Two"]);
});

it("drains partial speech and falls back on the next piece without repeating", async () => {
  const { streams, spoken, sources } = player();
  await flush();
  streams[0]!.chunk(audio());
  await flush();
  streams[0]!.end("crash");
  expect(spoken).toEqual([]);
  sources[0]!.onended();
  await flush();
  expect(spoken).toEqual(["Two"]);
  expect(streams[1]!.cancel).toHaveBeenCalledOnce();
});
