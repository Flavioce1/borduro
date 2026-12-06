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

export class VoiceRecorder {
  private stream: MediaStream | undefined;
  private audioCtx: AudioContext | undefined;
  private processor: ScriptProcessorNode | undefined;
  private source: MediaStreamAudioSourceNode | undefined;
  private chunks: Float32Array[] = [];
  private sampleRate = 48_000;
  private active = false;

  get recording(): boolean {
    return this.active;
  }

  async start(): Promise<void> {
    if (this.active) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(t("Microphone unavailable on this device."));
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const audioCtx = new AudioContext();
    const source = audioCtx.createMediaStreamSource(stream);
    const processor = audioCtx.createScriptProcessor(4096, 1, 1);

    this.chunks = [];
    this.sampleRate = audioCtx.sampleRate;
    processor.onaudioprocess = (event) => {
      if (!this.active) return;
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
  }

  async stop(): Promise<Uint8Array> {
    this.active = false;
    this.processor?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach((track) => track.stop());
    const ctx = this.audioCtx;
    this.processor = undefined;
    this.source = undefined;
    this.stream = undefined;
    this.audioCtx = undefined;
    if (ctx && ctx.state !== "closed") await ctx.close().catch(() => undefined);

    const total = this.chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const merged = new Float32Array(total);
    let offset = 0;
    for (const chunk of this.chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    this.chunks = [];
    return encodeWav16k(merged, this.sampleRate);
  }

  cancel(): void {
    void this.stop();
  }
}
