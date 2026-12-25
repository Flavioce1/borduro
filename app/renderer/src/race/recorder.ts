/**
 * Local voice recorder (Web Audio API -> 16 kHz mono PCM WAV, no dependencies).
 * The microphone is open only while recording, then released immediately.
 */
import { t } from "../../../shared/i18n";

export const TARGET_SAMPLE_RATE = 16_000;
export const MAX_RECORDING_MS = 12_000;

/** Linearly resamples to 16 kHz and encodes as 16-bit mono PCM WAV. */
export function encodeWav16k(samples: Float32Array, inputSampleRate: number): Uint8Array {
  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const outLength = Math.max(1, Math.round(samples.length / ratio));
  const pcm = new Int16Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = samples[idx] ?? 0;
    const s1 = samples[Math.min(idx + 1, samples.length - 1)] ?? s0;
    const value = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    pcm[i] = value < 0 ? Math.round(value * 0x8000) : Math.round(value * 0x7fff);
  }

  const dataBytes = pcm.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeStr = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, TARGET_SAMPLE_RATE, true);
  view.setUint32(28, TARGET_SAMPLE_RATE * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);

  new Int16Array(buffer, 44).set(pcm);
  return new Uint8Array(buffer);
}

type CaptureResources = {
  stream?: MediaStream;
  audioCtx?: AudioContext;
  source?: MediaStreamAudioSourceNode;
  processor?: ScriptProcessorNode;
};

async function releaseCapture(resources: CaptureResources): Promise<void> {
  if (resources.processor) resources.processor.onaudioprocess = null;
  resources.processor?.disconnect();
  resources.source?.disconnect();
  resources.stream?.getTracks().forEach((track) => track.stop());
  if (resources.audioCtx && resources.audioCtx.state !== "closed") {
    await resources.audioCtx.close().catch(() => undefined);
  }
}

export class VoiceRecorder {
  private stream: MediaStream | undefined;
  private audioCtx: AudioContext | undefined;
  private processor: ScriptProcessorNode | undefined;
  private source: MediaStreamAudioSourceNode | undefined;
  private chunks: Float32Array[] = [];
  private sampleRate = 48_000;
  private active = false;
  /** Bumped on every new capture and every stop so late async work drops itself. */
  private session = 0;
  private starting: Promise<void> | undefined;
  private limitTimer: ReturnType<typeof setTimeout> | undefined;

  get recording(): boolean {
    return this.active;
  }

  start(onLimit?: () => void): Promise<void> {
    if (this.active) return Promise.resolve();
    if (this.starting) return this.starting;
    if (!navigator.mediaDevices?.getUserMedia) {
      return Promise.reject(new Error(t("Microphone unavailable on this device.")));
    }
    const session = ++this.session;
    const attempt = this.openCapture(session, onLimit).finally(() => {
      if (this.starting === attempt) this.starting = undefined;
    });
    this.starting = attempt;
    return attempt;
  }

  private async openCapture(session: number, onLimit?: () => void): Promise<void> {
    const resources: CaptureResources = {};
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      resources.stream = stream;
      if (session !== this.session) {
        await releaseCapture(resources);
        return;
      }

      const audioCtx = new AudioContext();
      resources.audioCtx = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      resources.source = source;
      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      resources.processor = processor;

      this.chunks = [];
      this.sampleRate = audioCtx.sampleRate;
      processor.onaudioprocess = (event) => {
        if (!this.active || this.session !== session) return;
        const channel = event.inputBuffer.getChannelData(0);
        this.chunks.push(new Float32Array(channel));
      };

      source.connect(processor);
      processor.connect(audioCtx.destination);
      this.stream = stream;
      this.audioCtx = audioCtx;
      this.source = source;
      this.processor = processor;
      this.active = true;
      if (onLimit) {
        this.limitTimer = setTimeout(() => {
          if (this.session === session && this.active) onLimit();
        }, MAX_RECORDING_MS);
      }
    } catch (error) {
      await releaseCapture(resources);
      throw error;
    }
  }

  async stop(): Promise<Uint8Array> {
    this.session++;
    this.starting = undefined;
    this.active = false;
    clearTimeout(this.limitTimer);
    this.limitTimer = undefined;

    const resources: CaptureResources = {
      processor: this.processor,
      source: this.source,
      stream: this.stream,
      audioCtx: this.audioCtx,
    };
    this.processor = undefined;
    this.source = undefined;
    this.stream = undefined;
    this.audioCtx = undefined;
    const chunks = this.chunks;
    const sampleRate = this.sampleRate;
    this.chunks = [];
    await releaseCapture(resources);

    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const merged = new Float32Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    return encodeWav16k(merged, sampleRate);
  }

  cancel(): void {
    void this.stop();
  }
}

/** Why the microphone could not be opened, in the rider's language (the browser's own messages are in English). */
export function microphoneProblem(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotFoundError") return t("No microphone found. Plug one in, then try again.");
    if (error.name === "NotAllowedError") {
      return window.coach.platform === "win32"
        ? t("Borduro may not use the microphone: allow it for desktop apps in Windows Settings → Privacy & security → Microphone.")
        : t("Borduro may not use the microphone: allow it in the system's privacy settings.");
    }
    return t("Microphone unavailable.");
  }
  // The recorder's own errors are plain ones: a TypeError has the browser's words.
  return error instanceof Error && error.name === "Error" ? error.message : t("Microphone unavailable.");
}
