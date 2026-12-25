import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { GAME_NAMES } from "../../../../src/game/running";
import { t } from "../../../shared/i18n";
import { SCREEN_MODEL_MB, type ScreenReading, type ScreenStatus } from "../../../shared/screen";
import { fmtFixed } from "../format";

/** The running game, the state of the reading of its screen, and the last numbers read. */
export function useScreenReader() {
  const [status, setStatus] = useState<ScreenStatus>();
  const [reading, setReading] = useState<ScreenReading>();
  useEffect(() => {
    let live = true;
    const offStatus = window.coach.onScreenStatus(setStatus);
    const offReading = window.coach.onScreenReading(setReading);
    void window.coach.screenStatus().then(({ capture: _capture, reading: last, ...current }) => {
      if (!live) return;
      setStatus((cur) => cur ?? current);
      if (last) setReading((cur) => cur ?? last);
    }, () => undefined);
    return () => {
      live = false;
      offStatus();
      offReading();
    };
  }, []);
  const download = useCallback(() => void window.coach.downloadScreenReader().then(setStatus, () => undefined), []);
  return { status, reading, download };
}

/** What Borduro reads right now, written as the game writes it: "24.8 km · 31 km/h · 152 bpm". */
export function readingText(r: ScreenReading): string {
  return [
    r.distanceM !== undefined && `${fmtFixed(r.distanceM / 1000, r.distanceDecimals ?? 1)} km`,
    r.speedKmh !== undefined && `${fmtFixed(r.speedKmh, r.speedDecimals ?? 0)} km/h`,
    r.powerW !== undefined && `${r.powerW} W`,
    r.hr !== undefined && `${r.hr} bpm`,
    r.cadence !== undefined && `${r.cadence} ${t("rpm")}`,
  ].filter(Boolean).join(" · ");
}

/** What the rider agrees to by turning it on. */
export const screenNotice = () =>
  t("Reads the game's window on this computer, no picture is sent. Rouvy and MyWhoosh forbid robots and data extraction, without mentioning this use: it is your choice.");

/** One sentence on what is happening, and the one button that moves it forward. */
export function ScreenReaderState({ status, reading, onDownload }: { status: ScreenStatus; reading?: ScreenReading; onDownload: () => void }) {
  const [asked, setAsked] = useState(false);
  const game = status.game ? GAME_NAMES[status.game] : "";
  const text = {
    idle: t("Waiting for Rouvy or MyWhoosh."),
    "needs-model": t("The number reader must be downloaded once."),
    downloading: t("Downloading the number reader…"),
    "download-failed": t("The number reader could not be downloaded. {error} In the meantime, the coach works from your sensors, without the game's distance.", { error: status.downloadError ?? "" }),
    unavailable: t("The number reader does not work on this computer."),
    "needs-permission": asked
      ? t("Answer the question macOS shows, then restart Borduro. No question? Open the settings: if Borduro is already in the list (after an update), remove it and add it again.")
      : t("macOS must allow Borduro to see the game's window."),
    "no-window": t("{game} is running, its window is not found.", { game }),
    searching: t("Looking for the numbers of {game}: open a route in the game.", { game }),
    reading: reading ? readingText(reading) : "",
  }[status.state];
  return (
    <div className="grid gap-2">
      <p className="text-sm text-muted-foreground" role="status" data-testid="screen-state">{text}</p>
      {status.state === "downloading" && <Progress className="h-1.5" value={status.percent ?? 0} aria-label={t("Downloading the number reader…")} />}
      {(status.state === "needs-model" || status.state === "download-failed") && (
        <Button type="button" variant="outline" size="sm" className="h-auto min-h-8 w-fit max-w-full whitespace-normal py-1.5 text-left" onClick={onDownload}>{t("Download the number reader ({mb} MB)", { mb: SCREEN_MODEL_MB })}</Button>
      )}
      {status.state === "needs-permission" && (
        <Button type="button" variant="outline" size="sm" className="h-auto min-h-8 w-fit max-w-full whitespace-normal py-1.5 text-left" onClick={() => {
          setAsked(true);
          void window.coach.allowScreenReading(asked ? "settings" : "ask");
        }}>{asked ? t("Open macOS settings") : t("Allow in macOS")}</Button>
      )}
    </div>
  );
}
