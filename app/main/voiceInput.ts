import path from "node:path";
import { t } from "../shared/i18n";
import { NotLoaded, PARAKEET_MB, type Parakeet } from "./parakeet";
import {
  cleanWhisperOutput,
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
  WHISPER_MODELS,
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
  /** The larger model the rider may add; whisper answers when it is missing or fails. */
  parakeet?: Parakeet;
}

/** A letter that neither French nor English uses, such as a Greek or a Cyrillic one. */
const OTHER_ALPHABET = /(?!\p{Script=Latin})\p{L}/u;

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
  private racing = false;

  constructor(private readonly deps: VoiceInputDeps) {}

  async status(options: { recheck?: boolean } = {}): Promise<WhisperStatus> {
    if (options.recheck) resetWhisperProbes();
    return this.withParakeet(await this.whisperStatus());
  }

  private async whisperStatus(): Promise<WhisperStatus> {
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

  /** The status once the larger model is counted in: ready with it alone, and offered when only whisper is there. */
  private withParakeet(whisper: WhisperStatus): WhisperStatus {
    const { parakeet } = this.deps;
    if (!parakeet?.supported) return whisper;
    const { model, percent = 0, downloadError } = parakeet.model.status();
    const { action, ...rest } = whisper;
    if (model === "ready") return { ...rest, ready: true, state: "ready", message: t("Voice questions ready. Speech stays on this computer.") };
    if (whisper.state !== "ready" || action) return whisper;
    if (model === "downloading") return { ...rest, state: "downloading", percent, message: t("Downloading the speech model, {percent}%.", { percent }) };
    const message = downloadError
      ? t("The speech model could not be downloaded. {error}", { error: downloadError })
      : t("Voice questions ready. A more accurate speech model is available ({size}).", { size: t("{n} MB", { n: PARAKEET_MB }) });
    return { ...rest, action: "upgrade", message };
  }

  publish(): void {
    void this.status().then(this.deps.broadcast, () => undefined);
  }

  /** What failed was told in the language of the moment: with another one, it can be tried again. */
  forgetFailures(): void {
    resetWhisperProbes();
    if (this.downloadState?.phase === "failed") this.downloadState = undefined;
    this.deps.parakeet?.model.forgetFailure();
  }

  /** Starts the model download, or joins the one running: whisper's model first, then the larger one. */
  download(): Promise<WhisperStatus> {
    if (this.downloading) return this.downloading;
    const { parakeet } = this.deps;
    const installed = findWhisperModel(this.deps.config());
    if (parakeet?.supported && installed && path.basename(installed) !== WHISPER_MODELS.tiny.file) {
      return parakeet.model.download().then(() => this.status());
    }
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
    const status = await this.whisperStatus();
    if (this.deps.parakeet?.usable || !status.ready || !status.binaryPath || !status.modelPath) return;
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

  /** Loads the larger model for a race, and gives its memory back afterwards. */
  race(on: boolean): void {
    this.racing = on;
    const { parakeet } = this.deps;
    if (!on) return parakeet?.stop();
    try {
      if (parakeet?.usable) parakeet.start();
    } catch {
      // The first question tries again, then turns to whisper.
    }
  }

  async transcribe(wav: Uint8Array): Promise<TranscribeResult> {
    const started = Date.now();
    const { parakeet } = this.deps;
    const status = await this.whisperStatus();
    if (parakeet?.usable && wav.byteLength > 100) {
      try {
        const text = cleanWhisperOutput(await parakeet.transcribe(wav, !status.ready || !this.racing));
        const ms = Date.now() - started;
        if (!text) return { ok: false, error: t("No speech detected."), ms };
        if (!OTHER_ALPHABET.test(text)) return { ok: true, text, ms };
        // It guesses the language, and got it wrong: whisper, which is told the language, answers this question.
      } catch (e) {
        // Whisper answers this question instead.
        if (!(e instanceof NotLoaded)) console.error("Parakeet failed:", e);
      } finally {
        // Loaded for this recording alone, such as a question that comes as the race ends: nothing else would stop it.
        if (!this.racing) parakeet.stop();
      }
    }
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
