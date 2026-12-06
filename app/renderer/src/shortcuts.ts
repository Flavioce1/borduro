import { t } from "../../shared/i18n";
import type { ShortcutFailure } from "../../shared/shortcuts";

/** Labels for the global shortcuts, per platform (Cmd on macOS, Ctrl on Windows). */
const mac = () => window.coach.platform === "darwin";

export const shortcutLabel = (letter: "A" | "E" | "V") => (mac() ? `⌘ ⇧ ${letter}` : t("Ctrl Shift {letter}", { letter }));

/** Names of the keys a remote sends, as the rider knows them. */
const KEY_NAMES: Readonly<Record<string, () => string>> = {
  MediaPlayPause: () => t("Play/Pause"),
  MediaNextTrack: () => t("Next track"),
  MediaPreviousTrack: () => t("Previous track"),
  MediaStop: () => t("Media stop"),
  VolumeUp: () => t("Volume up"),
  VolumeDown: () => t("Volume down"),
  VolumeMute: () => t("Volume mute"),
  Space: () => t("Space bar"),
  Up: () => "↑",
  Down: () => "↓",
  Left: () => "←",
  Right: () => "→",
};

/** A key chosen for the remote, written for the rider ("⌘ ⇧ K", "Ctrl Shift K", "Play/Pause"). */
export function keyLabel(accelerator: string): string {
  const parts = accelerator.split("+");
  const key = parts.pop() ?? "";
  const mods = parts.map((mod) => {
    if (mac()) return ({ CommandOrControl: "⌘", Command: "⌘", Super: "⌘", Control: "⌃", Alt: "⌥", AltGr: "⌥", Shift: "⇧" } as Record<string, string>)[mod] ?? mod;
    return ({ CommandOrControl: "Ctrl", Control: "Ctrl", Super: "Win", Shift: t("Shift") } as Record<string, string>)[mod] ?? mod;
  });
  return [...mods, KEY_NAMES[key]?.() ?? key].join(" ");
}

/** Why a remote key does not work, and what to do about it. */
export function remoteKeyMessage(failure: Pick<ShortcutFailure, "accelerator" | "problem">): string {
  const key = keyLabel(failure.accelerator);
  if (failure.problem === "needs-accessibility") {
    return t("The {key} key needs the Accessibility permission on macOS: allow it in Settings, Handlebar remote.", { key });
  }
  if (failure.problem === "taken") return t("The {key} key is held by another app: choose another one in Settings.", { key });
  if (failure.problem === "reserved") return t("The {key} key is already one of Borduro's shortcuts.", { key });
  return t("The {key} key cannot be used as a shortcut.", { key });
}
