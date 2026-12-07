import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { WhisperStatusMessage } from "../../../shared/api";
import { t } from "../../../shared/i18n";

/**
 * The voice status from the main process, kept up to date (download progress included), and the action that
 * starts or retries the model download. `automatic` starts the download as soon as the model is found missing.
 */
export function useWhisperStatus({ automatic = false }: { automatic?: boolean } = {}) {
  const [status, setStatus] = useState<WhisperStatusMessage>();

  useEffect(() => {
    let live = true;
    const off = window.coach.onWhisperStatus(setStatus);
    void window.coach.whisperStatus().then(
      (current) => {
        if (!live) return;
        setStatus(current);
        if (automatic && current.state === "needs-model") void window.coach.downloadWhisperModel({ automatic: true }).catch(() => undefined);
      },
      () => undefined,
    );
    return () => {
      live = false;
      off();
    };
  }, [automatic]);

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
  return t("Download speech model");
};

/** Voice questions: what is happening in one sentence, the progress bar while downloading, and one button. */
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
    </div>
  );
}
