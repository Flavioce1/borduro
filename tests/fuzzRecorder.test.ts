import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeWav16k, VoiceRecorder } from "../app/renderer/src/race/recorder";
import { forSeeds } from "./fixtures/random";

const samplesOf = (wav: Uint8Array) => new Int16Array(wav.buffer, 44, (wav.length - 44) / 2);

/** What the browser hands out for one recording: the microphone's track and the audio context around it. */
class Microphone {
  live = true;
  getTracks = () => [{ stop: () => { this.live = false; } }];
}

class Context {
  static all: Context[] = [];
  static failing = false;
  sampleRate = 16_000;
  state = "running";
  destination = {};
  node: { onaudioprocess?: ((event: unknown) => void) | null; connect: () => void; disconnect: () => void } = { connect() {}, disconnect() {} };

  constructor() {
    Context.all.push(this);
  }

  createMediaStreamSource() {
    return { connect() {}, disconnect() {} };
  }

  createScriptProcessor() {
    if (Context.failing) throw new Error("No audio");
    return this.node;
  }

  async close() {
    this.state = "closed";
  }

  hear(value: number): void {
    this.node.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(16).fill(value) } });
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  Context.all = [];
  Context.failing = false;
});

describe("the voice recorder", () => {
  it("leaves no microphone open and mixes no two questions, whatever the order of keys, permissions and failures", async () => {
    await forSeeds(300, async (random) => {
      Context.all = [];
      const asked: { microphone: Microphone; grant: () => void; refuse: () => void }[] = [];
      const given: Microphone[] = [];
      vi.stubGlobal("AudioContext", Context);
      vi.stubGlobal("navigator", {
        mediaDevices: {
          getUserMedia: () => new Promise<Microphone>((resolve, reject) => {
            const microphone = new Microphone();
            asked.push({
              microphone,
              grant: () => { given.push(microphone); resolve(microphone); },
              refuse: () => reject(new Error("Refused")),
            });
          }),
        },
      });
      const recorder = new VoiceRecorder();
      const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
      // Each block of sound has its own level, so the recording says which ones it holds.
      let level = 0;
      let heard: number[] = [];
      const check = (wav: Uint8Array) => {
        const blocks = samplesOf(wav);
        if (!heard.length) expect([...blocks]).toEqual([0]);
        else expect([...blocks]).toEqual(heard.flatMap((l) => Array<number>(16).fill(Math.round(l * 0x7fff))));
        heard = [];
      };
      const stop = async () => {
        const wav = recorder.stop();
        expect(recorder.recording).toBe(false);
        check(await wav);
      };
      for (let step = 0; step < 25; step++) {
        Context.failing = random.chance(0.1);
        switch (random.int(0, 6)) {
          case 0:
          case 1:
            recorder.start().catch(() => undefined);
            break;
          case 2:
            asked.splice(random.int(0, Math.max(0, asked.length - 1)), 1)[0]?.grant();
            break;
          case 3:
            if (random.chance(0.3)) asked.shift()?.refuse();
            break;
          case 4:
            await stop();
            break;
          case 5:
            if (random.chance(0.3)) { recorder.cancel(); heard = []; }
            break;
          default:
            // Sound reaches every context, the late callbacks of a closed one included.
            for (const context of Context.all) {
              level = (level % 900) + 1;
              context.hear(level / 1000);
              if (recorder.recording && context === Context.all.at(-1)) heard.push(level / 1000);
            }
        }
        // Sometimes the next key comes before the last one has had its effect.
        if (random.chance(0.3)) continue;
        await settle();
        // The microphone in use, or none.
        expect(given.filter((m) => m.live)).toHaveLength(recorder.recording ? 1 : 0);
      }
      await stop();
      for (const request of asked) request.grant();
      await settle();
      expect(given.filter((m) => m.live)).toEqual([]);
      expect(Context.all.filter((c) => c.state !== "closed")).toEqual([]);
    });
  });

  it("writes the same sound at 16 kHz, whatever the rate of the microphone", async () => {
    await forSeeds(150, (random) => {
      const rate = random.pick([8000, 16_000, 22_050, 32_000, 44_100, 48_000, 96_000, 192_000]);
      const length = random.pick([0, 1, 2, 3, random.int(4, 4000)]);
      // Low enough for the straight line between two samples to follow the wave.
      const hz = random.int(50, rate / 100);
      const loud = random.next() * 1.5;
      const wave = (seconds: number) => Math.max(-1, Math.min(1, loud * Math.sin(2 * Math.PI * hz * seconds)));
      const wav = encodeWav16k(Float32Array.from({ length }, (_, i) => wave(i / rate)), rate);
      const header = new DataView(wav.buffer);
      const samples = samplesOf(wav);
      expect(header.getUint32(4, true)).toBe(wav.length - 8);
      expect(header.getUint32(40, true)).toBe(samples.length * 2);
      expect(Math.abs(samples.length - (length * 16_000) / rate)).toBeLessThanOrEqual(1);
      for (const [i, sample] of samples.entries()) {
        // Past the last sample of the microphone, its value is held.
        const seconds = Math.min(i / 16_000, Math.max(0, length - 1) / rate);
        // Too loud, the wave is cut flat: a straight line between two samples misses the corner of the cut.
        expect(Math.abs(sample / 32_768 - wave(seconds))).toBeLessThan(loud > 1 ? 0.03 : 0.001);
      }
    });
  });
});
