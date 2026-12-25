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
  Plus: () => "+",
  Enter: () => t("Enter"),
  Backspace: () => t("Backspace"),
  Delete: () => t("Del"),
  Insert: () => t("Insert"),
  Home: () => t("Home"),
  End: () => t("End"),
  PageUp: () => t("Page up"),
  PageDown: () => t("Page down"),
  PrintScreen: () => t("Print screen"),
};
const NUMPAD_SIGNS: Readonly<Record<string, string>> = { dec: ".", add: "+", sub: "-", mult: "*", div: "/" };

function keyName(key: string): string {
  const pad = /^num(\d|dec|add|sub|mult|div)$/.exec(key)?.[1];
  return pad ? t("Numpad {key}", { key: NUMPAD_SIGNS[pad] ?? pad }) : KEY_NAMES[key]?.() ?? key;
}

/** A key chosen for the remote, written for the rider ("⌘ ⇧ K", "Ctrl Shift K", "Play/Pause"). */
export function keyLabel(accelerator: string): string {
  const parts = accelerator.split("+");
  const key = parts.pop() ?? "";
  const mods = parts.map((mod) => {
    if (mac()) return ({ CommandOrControl: "⌘", Command: "⌘", Super: "⌘", Control: "⌃", Alt: "⌥", AltGr: "⌥", Shift: "⇧" } as Record<string, string>)[mod] ?? mod;
    return ({ CommandOrControl: "Ctrl", Control: "Ctrl", Super: "Win", Shift: t("Shift") } as Record<string, string>)[mod] ?? mod;
  });
  return [...mods, keyName(key)].join(" ");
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
