import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_RECORDING_MS, VoiceRecorder } from "../app/renderer/src/race/recorder";

interface FakeTrack {
  stopped: boolean;
  stop: () => void;
}

interface FakeStream {
  tracks: FakeTrack[];
  getTracks: () => FakeTrack[];
}

interface FakeNode {
  connected: boolean;
  disconnected: number;
  connect: () => void;
  disconnect: () => void;
}

interface FakeProcessor extends FakeNode {
  onaudioprocess: ((event: { inputBuffer: { getChannelData: (ch: number) => Float32Array } }) => void) | null;
  emit: (value: number, length?: number) => void;
}

interface FakeAudioContext {
  sampleRate: number;
  state: "running" | "closed";
  destination: object;
  closed: number;
  source: FakeNode | undefined;
  processor: FakeProcessor | undefined;
  createMediaStreamSource: (stream: FakeStream) => FakeNode;
  createScriptProcessor: () => FakeProcessor;
  close: () => Promise<void>;
}

interface PendingRequest {
  stream: FakeStream;
  resolve: () => void;
  reject: (err: unknown) => void;
}

function makeTrack(): FakeTrack {
  const track: FakeTrack = {
    stopped: false,
    stop() {
      track.stopped = true;
    },
  };
  return track;
}

function makeStream(): FakeStream {
  const tracks = [makeTrack()];
  return { tracks, getTracks: () => tracks };
}

function makeNode(): FakeNode {
  return {
    connected: false,
    disconnected: 0,
    connect() {
      this.connected = true;
    },
    disconnect() {
      this.connected = false;
      this.disconnected++;
    },
  };
}

function decodePcmSamples(wav: Uint8Array): Int16Array {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const dataBytes = view.getUint32(40, true);
  return new Int16Array(wav.buffer, wav.byteOffset + 44, dataBytes / 2);
}

describe("VoiceRecorder", () => {
  let requests: PendingRequest[];
  let contexts: FakeAudioContext[];
  let setupError: Error | undefined;
  let getUserMedia: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    requests = [];
    contexts = [];
    setupError = undefined;

    getUserMedia = vi.fn(() => {
      const stream = makeStream();
      return new Promise<FakeStream>((resolve, reject) => {
        requests.push({
          stream,
          resolve: () => resolve(stream),
          reject,
        });
      });
    });

    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });

    class MockAudioContext implements FakeAudioContext {
      sampleRate = 16_000;
      state: "running" | "closed" = "running";
      destination = {};
      closed = 0;
      source: FakeNode | undefined;
      processor: FakeProcessor | undefined;

      constructor() {
        contexts.push(this);
      }

      createMediaStreamSource(): FakeNode {
        this.source = makeNode();
        return this.source;
      }

      createScriptProcessor(): FakeProcessor {
        if (setupError) throw setupError;
        const base = makeNode();
        const processor: FakeProcessor = {
          ...base,
          onaudioprocess: null,
          emit(value: number, length = 64) {
            const data = new Float32Array(length).fill(value);
            processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => data } });
          },
        };
        this.processor = processor;
        return processor;
      }

      async close(): Promise<void> {
        this.state = "closed";
        this.closed++;
      }
    }

    vi.stubGlobal("AudioContext", MockAudioContext);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("joins a second start while getUserMedia is pending without leaking or doubling audio", async () => {
    const recorder = new VoiceRecorder();

    const first = recorder.start();
    const second = recorder.start();

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(1);

    requests[0]!.resolve();
    await Promise.all([first, second]);

    expect(recorder.recording).toBe(true);
    expect(contexts).toHaveLength(1);

    contexts[0]!.processor!.emit(0.5, 16);
    const wav = await recorder.stop();

    expect(recorder.recording).toBe(false);
    expect(requests[0]!.stream.tracks[0]!.stopped).toBe(true);
    expect(contexts[0]!.state).toBe("closed");
    expect(contexts[0]!.processor!.disconnected).toBeGreaterThanOrEqual(1);
    expect(contexts[0]!.source!.disconnected).toBeGreaterThanOrEqual(1);
    expect(decodePcmSamples(wav).length).toBe(16);
  });

  it("does not leak the first stream or double-append audio when a later recording runs", async () => {
    const recorder = new VoiceRecorder();

    const first = recorder.start();
    const second = recorder.start();

    // Resolve whichever requests were issued.
    for (const req of requests) req.resolve();
    await Promise.all([first, second]);

    const firstProcessor = contexts[0]!.processor!;
    firstProcessor.emit(0.5, 16);
    await recorder.stop();

    // Every stream and context created must be stopped/closed after stop().
    for (const req of requests) {
      expect(req.stream.tracks[0]!.stopped).toBe(true);
    }
    for (const ctx of contexts) {
      expect(ctx.state).toBe("closed");
    }

    // Start a fresh recording and ensure no stale processor can append to it.
    const third = recorder.start();
    requests[requests.length - 1]!.resolve();
    await third;

    const latestProcessor = contexts[contexts.length - 1]!.processor!;
    firstProcessor.emit(0.9, 16);
    latestProcessor.emit(0.25, 16);
    const wav = await recorder.stop();

    // Only the latest processor's 16 samples should be present.
    expect(decodePcmSamples(wav).length).toBe(16);
  });

  it("keeps the active recording intact when start is called again", async () => {
    const recorder = new VoiceRecorder();
    const p = recorder.start();
    requests[0]!.resolve();
    await p;

    contexts[0]!.processor!.emit(0.4, 16);
    await recorder.start();

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(contexts).toHaveLength(1);

    const wav = await recorder.stop();
    expect(decodePcmSamples(wav).length).toBe(16);
    expect(requests[0]!.stream.tracks[0]!.stopped).toBe(true);
    expect(contexts[0]!.state).toBe("closed");
  });

  it("stops a pending stream and never starts recording if cancelled before getUserMedia resolves", async () => {
    const recorder = new VoiceRecorder();
    const startPromise = recorder.start();

    recorder.cancel();
    requests[0]!.resolve();
    await startPromise;

    expect(recorder.recording).toBe(false);
    expect(requests[0]!.stream.tracks[0]!.stopped).toBe(true);
    expect(contexts).toHaveLength(0);
  });

  it("stops the stream and discards a stale pending start if a new recording begins after cancel", async () => {
    const recorder = new VoiceRecorder();
    const first = recorder.start();
    recorder.cancel();

    const second = recorder.start();
    expect(requests).toHaveLength(2);

    // Resolve the cancelled first request after the second has already started.
    requests[0]!.resolve();
    await first;
    expect(requests[0]!.stream.tracks[0]!.stopped).toBe(true);
    expect(recorder.recording).toBe(false);

    requests[1]!.resolve();
    await second;
    expect(recorder.recording).toBe(true);
    expect(contexts).toHaveLength(1);

    contexts[0]!.processor!.emit(0.25, 16);
    const wav = await recorder.stop();
    expect(decodePcmSamples(wav).length).toBe(16);
    expect(requests[1]!.stream.tracks[0]!.stopped).toBe(true);
    expect(contexts[0]!.state).toBe("closed");
  });

  it("releases acquired resources when audio setup fails and allows a later start", async () => {
    const recorder = new VoiceRecorder();
    setupError = new Error("processor boom");

    const failed = recorder.start();
    requests[0]!.resolve();
    await expect(failed).rejects.toThrow("processor boom");

    expect(recorder.recording).toBe(false);
    expect(requests[0]!.stream.tracks[0]!.stopped).toBe(true);
    expect(contexts[0]!.source!.disconnected).toBe(1);
    expect(contexts[0]!.state).toBe("closed");

    setupError = undefined;
    const retried = recorder.start();
    requests[1]!.resolve();
    await retried;
    expect(recorder.recording).toBe(true);
    await recorder.stop();
    expect(requests[1]!.stream.tracks[0]!.stopped).toBe(true);
    expect(contexts[1]!.state).toBe("closed");
  });

  it("ties the limit timer to its recording so stopping cancels it and a new recording gets its own", async () => {
    vi.useFakeTimers();
    const recorder = new VoiceRecorder();
    const onLimit1 = vi.fn();
    const onLimit1Joined = vi.fn();
    const onLimit2 = vi.fn();

    const p1 = recorder.start(onLimit1);
    const p1Joined = recorder.start(onLimit1Joined);
    requests[0]!.resolve();
    await Promise.all([p1, p1Joined]);

    vi.advanceTimersByTime(MAX_RECORDING_MS - 1_000);
    await recorder.stop();

    const p2 = recorder.start(onLimit2);
    requests[1]!.resolve();
    await p2;

    // Cross the deadline of recording 1: nothing should fire.
    vi.advanceTimersByTime(2_000);
    expect(onLimit1).not.toHaveBeenCalled();
    expect(onLimit1Joined).not.toHaveBeenCalled();
    expect(onLimit2).not.toHaveBeenCalled();

    // Reach the deadline of recording 2: only recording 2's callback fires once.
    vi.advanceTimersByTime(MAX_RECORDING_MS - 2_000);
    expect(onLimit1).not.toHaveBeenCalled();
    expect(onLimit1Joined).not.toHaveBeenCalled();
    expect(onLimit2).toHaveBeenCalledTimes(1);

    await recorder.stop();
  });
});
