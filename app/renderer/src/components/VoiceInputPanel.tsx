import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { WhisperStatusMessage } from "../../../shared/api";
import { getLanguage, t } from "../../../shared/i18n";
import { MicrophoneTest } from "./MicrophoneTest";

/** Voice questions cannot work, with or without a microphone: nothing to ask the system for. */
const WITHOUT_ENGINE: readonly WhisperStatusMessage["state"][] = ["engine-missing", "engine-failed", "unsupported"];

/**
 * The voice status from the main process, kept up to date (download progress included), and the action that
 * starts or retries the model download. Nothing downloads until the rider asks for it.
 */
export function useWhisperStatus() {
  const [status, setStatus] = useState<WhisperStatusMessage>();
  const language = getLanguage();

  // Asked again in a new language: the main process writes the sentence.
  useEffect(() => {
    let live = true;
    const off = window.coach.onWhisperStatus(setStatus);
    void window.coach.whisperStatus().then(
      (current) => {
        if (live) setStatus(current);
      },
      () => undefined,
    );
    return () => {
      live = false;
      off();
    };
  }, [language]);

  const download = useCallback(async () => {
    try {
      setStatus(await window.coach.downloadWhisperModel());
    } catch {
      setStatus((cur) => ({ ready: cur?.ready ?? false, state: "download-failed", action: "retry", message: t("Download failed.") }));
    }
  }, []);

  /** "Check again" after an engine failure: asking for the status probes the engine again. */
  const recheck = useCallback(async () => {
    try {
      setStatus(await window.coach.whisperStatus({ recheck: true }));
    } catch {
      // The status already on screen stays.
    }
  }, []);

  return { status, download, recheck };
}

const actionLabel = (status: WhisperStatusMessage): string => {
  if (status.action === "upgrade") return t("Get the more accurate model");
  if (status.state === "engine-failed") return t("Check again");
  if (status.action === "retry") return t("Try again");
  return t("Download the speech model ({mb} MB)", { mb: status.downloadMB ?? 0 });
};

/** Voice questions: what is happening in one sentence, the progress bar while downloading, one button, and the test of the microphone. */
export function VoiceInputPanel({ status, onDownload, onRecheck }: { status?: WhisperStatusMessage; onDownload: () => void; onRecheck: () => void }) {
  if (!status) return null;
  return (
    <div className="grid gap-2">
      <p className="text-xs text-muted-foreground" role="status" aria-live="polite">{status.message}</p>
      {status.state === "downloading" && (
        <Progress className="h-1.5" value={status.percent ?? 0} aria-label={t("Downloading the speech model")} />
      )}
      {status.action && status.state !== "downloading" && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => (status.state === "engine-failed" ? onRecheck() : onDownload())}
        >
          {actionLabel(status)}
        </Button>
      )}
      {!WITHOUT_ENGINE.includes(status.state) && <MicrophoneTest ready={status.ready} />}
    </div>
  );
}
