import { t } from "../shared/i18n";
import {
  describeWhisper,
  downloadWhisperModel,
  findWhisperModel,
  RECOMMENDED_MODEL,
  resetWhisperProbes,
  resolveWhisperEngine,
  silentWav16k,
  transcribeWav,
  type BinaryProbe,
  type ModelDownloadState,
  type TranscribeResult,
  type WhisperConfig,
  type WhisperStatus,
} from "./whisper";

export interface VoiceInputDeps {
  config: () => WhisperConfig;
  /** Packaged app (a missing engine is then a damaged installation). */
  packaged: boolean;
  /** Sends the new status to every window. */
  broadcast: (status: WhisperStatus) => void;
  probe?: BinaryProbe;
  download?: typeof downloadWhisperModel;
}

/**
 * Voice questions in the main process: one status for every window, a single model download at a time
 * (started only by the rider, from a button that gives its size), and a warm-up run so the first real question does
 * not pay for loading the model and compiling the Metal shaders.
 */
export class VoiceInput {
  private downloadState: ModelDownloadState | undefined;
  private downloading: Promise<WhisperStatus> | undefined;
  private warming: Promise<unknown> | undefined;
  private warmedFor = "";
  /** Seen on a real run (the warm-up or a question): the processor cannot run the engine. */
  private unsupported = false;

  constructor(private readonly deps: VoiceInputDeps) {}

  async status(options: { recheck?: boolean } = {}): Promise<WhisperStatus> {
    if (options.recheck) resetWhisperProbes();
    const config = this.deps.config();
    const engine = await resolveWhisperEngine(config, this.deps.probe);
    return describeWhisper({
      engine,
      modelPath: findWhisperModel(config),
      download: this.downloadState,
      packaged: this.deps.packaged,
      unsupported: this.unsupported,
    });
  }

  private publish(): void {
    void this.status().then(this.deps.broadcast, () => undefined);
  }

  /** Starts the model download, or joins the one running. */
  download(): Promise<WhisperStatus> {
    if (this.downloading) return this.downloading;
    resetWhisperProbes();
    this.downloadState = { phase: "downloading", percent: 0 };
    this.publish();
    const run = this.deps.download ?? downloadWhisperModel;
    this.downloading = run(this.deps.config().userDataDir, RECOMMENDED_MODEL, {
      onProgress: (state) => {
        this.downloadState = state;
        this.publish();
      },
    })
      .then(async (res) => {
        this.downloadState = res.ok ? undefined : { phase: "failed", error: res.error ?? t("unknown error") };
        const status = await this.status();
        this.deps.broadcast(status);
        if (res.ok) void this.warmUp();
        return status;
      })
      .finally(() => {
        this.downloading = undefined;
      });
    return this.downloading;
  }

  /** Runs whisper once on a second of silence, once per engine and model, and only when both are there. */
  async warmUp(): Promise<void> {
    const status = await this.status();
    if (!status.ready || !status.binaryPath || !status.modelPath) return;
    const key = `${status.binaryPath}|${status.modelPath}`;
    if (this.warmedFor !== key) {
      this.warmedFor = key;
      this.warming = this.run(silentWav16k(), status).finally(() => (this.warming = undefined));
    }
    await this.warming?.catch(() => undefined);
  }

  private async run(wav: Uint8Array, { binaryPath, modelPath }: WhisperStatus): Promise<TranscribeResult> {
    const result = await transcribeWav(wav, { ...this.deps.config(), binaryPath, modelPath });
    if (result.unsupported && !this.unsupported) {
      this.unsupported = true;
      this.publish();
    }
    return result;
  }

  async transcribe(wav: Uint8Array): Promise<TranscribeResult> {
    const started = Date.now();
    const status = await this.status();
    if (!status.ready || !status.binaryPath || !status.modelPath) {
      // No model yet: say its size and where to get it, never download it unasked.
      if (status.state === "needs-model") {
        return { ok: false, error: `${status.message} ${t("Download it in Settings.")}`, ms: Date.now() - started };
      }
      return { ok: false, error: status.message, ms: Date.now() - started };
    }
    // A warm-up still running would only slow this question down by running beside it.
    await this.warming?.catch(() => undefined);
    const result = await this.run(wav, status);
    const benign = [t("No speech detected."), t("Recording too short.")];
    if (!result.ok && !result.unsupported && result.error && !benign.includes(result.error)) {
      // The engine may have broken since it was checked: check it again and tell every window.
      resetWhisperProbes();
      this.publish();
    }
    return result;
  }
}
