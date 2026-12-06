/**
 * Global shortcuts of the race window: Borduro's own, and the keys the rider picks for a handlebar remote.
 *
 * Keys are written in Electron's accelerator syntax ("CommandOrControl+Shift+A", "MediaPlayPause", "F13"): modifiers
 * and one key joined by "+". This module has no Electron import, so the rules can be tested without the app.
 */

export type ShortcutRole = "attack" | "status" | "voice" | "remote-voice" | "remote-status";

/** Why a key cannot be used: not a key Electron knows, one of Borduro's own, held by another app, or (macOS) a media key without the Accessibility permission. */
export type ShortcutProblem = "invalid" | "reserved" | "taken" | "needs-accessibility";

export interface ShortcutFailure {
  role: ShortcutRole;
  accelerator: string;
  problem: ShortcutProblem;
}

/** Borduro's own shortcuts during a race. */
export const BUILTIN_SHORTCUTS = {
  attack: "CommandOrControl+Shift+A",
  status: "CommandOrControl+Shift+E",
  voice: "CommandOrControl+Shift+V",
} as const satisfies Record<"attack" | "status" | "voice", string>;

const MODIFIER_ORDER = ["CommandOrControl", "Command", "Control", "Alt", "AltGr", "Shift", "Super"] as const;
const MODIFIERS: Readonly<Record<string, (typeof MODIFIER_ORDER)[number]>> = {
  commandorcontrol: "CommandOrControl",
  cmdorctrl: "CommandOrControl",
  command: "Command",
  cmd: "Command",
  control: "Control",
  ctrl: "Control",
  alt: "Alt",
  option: "Alt",
  altgr: "AltGr",
  shift: "Shift",
  super: "Super",
  meta: "Super",
};

/** The media keys that macOS only lets an app hold once it is trusted for Accessibility (Electron's globalShortcut docs). */
export const MEDIA_KEYS = ["MediaPlayPause", "MediaNextTrack", "MediaPreviousTrack", "MediaStop"] as const;
export const VOLUME_KEYS = ["VolumeUp", "VolumeDown", "VolumeMute"] as const;

const NAMED_KEYS = [
  "Plus", "Space", "Tab", "Capslock", "Numlock", "Scrolllock", "Backspace", "Delete", "Insert", "Enter",
  "Up", "Down", "Left", "Right", "Home", "End", "PageUp", "PageDown", "Escape", "PrintScreen",
  ...VOLUME_KEYS, ...MEDIA_KEYS,
  "num0", "num1", "num2", "num3", "num4", "num5", "num6", "num7", "num8", "num9",
  "numdec", "numadd", "numsub", "nummult", "numdiv",
];
const KEY_NAMES: ReadonlyMap<string, string> = new Map([
  ...NAMED_KEYS.map((name) => [name.toLowerCase(), name] as const),
  ["return", "Enter"],
  ["esc", "Escape"],
]);
const PUNCTUATION = new Set([...")!@#$%^&*(:;+=<,_->.?/~`{][|\\}\""]);

/** The key part of an accelerator in its canonical spelling, or undefined when Electron would not know it. */
function keyName(raw: string): string | undefined {
  if (/^[a-z0-9]$/i.test(raw)) return raw.toUpperCase();
  const f = /^f(\d{1,2})$/i.exec(raw);
  if (f) return Number(f[1]) >= 1 && Number(f[1]) <= 24 ? `F${Number(f[1])}` : undefined;
  if (raw.length === 1 && PUNCTUATION.has(raw)) return raw;
  return KEY_NAMES.get(raw.toLowerCase());
}

/**
 * The accelerator in one spelling (modifiers in a fixed order, aliases resolved), or undefined when it is not one:
 * exactly one key, any modifiers, each at most once. "Plus" stands for the + key, which cannot appear as itself.
 */
export function canonicalAccelerator(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const parts = value.trim().split("+");
  if (parts.length === 0 || parts.length > 5 || parts.some((part) => part.trim() === "")) return undefined;
  const mods = new Set<(typeof MODIFIER_ORDER)[number]>();
  for (const part of parts.slice(0, -1)) {
    const mod = MODIFIERS[part.trim().toLowerCase()];
    if (!mod || mods.has(mod)) return undefined;
    mods.add(mod);
  }
  const key = keyName((parts.at(-1) as string).trim());
  if (!key) return undefined;
  return [...MODIFIER_ORDER.filter((mod) => mods.has(mod)), key].join("+");
}

/** The accelerator as the system sees it: CommandOrControl is Command on macOS, Control elsewhere. */
function resolved(accelerator: string, platform: string): string | undefined {
  const canonical = canonicalAccelerator(accelerator);
  if (!canonical) return undefined;
  return canonicalAccelerator(canonical.replace(/^CommandOrControl(?=\+)/, platform === "darwin" ? "Command" : "Control"));
}

/** True when two accelerators are the same key press on this platform. */
export function sameShortcut(a: string, b: string, platform: string): boolean {
  const left = resolved(a, platform);
  return left !== undefined && left === resolved(b, platform);
}

export function isMediaKey(accelerator: string): boolean {
  const key = canonicalAccelerator(accelerator)?.split("+").at(-1);
  return (MEDIA_KEYS as readonly string[]).includes(key ?? "");
}

/** True for a key that types text (a letter, a digit, a sign, space or enter without Command, Control or Alt). */
export function typesText(accelerator: string): boolean {
  const parts = canonicalAccelerator(accelerator)?.split("+");
  if (!parts) return false;
  const key = parts.at(-1) as string;
  const mods = parts.slice(0, -1).filter((mod) => mod !== "Shift");
  return mods.length === 0 && (/^[A-Z0-9]$/.test(key) || PUNCTUATION.has(key) || ["Space", "Enter", "Tab", "Backspace", "Plus"].includes(key));
}

/** What is wrong with a remote key chosen by the rider, before trying to register it. */
export function remoteKeyProblem(accelerator: string, platform: string): "invalid" | "reserved" | undefined {
  if (!canonicalAccelerator(accelerator)) return "invalid";
  return Object.values(BUILTIN_SHORTCUTS).some((own) => sameShortcut(own, accelerator, platform)) ? "reserved" : undefined;
}

export interface ShortcutHost {
  platform: string;
  /** globalShortcut.register: false when the system refuses it. May throw on a key it cannot parse. */
  register(accelerator: string, callback: () => void): boolean;
  /** macOS: whether the app is trusted for Accessibility, which media keys need. */
  trustedForMediaKeys(): boolean;
}

/** Why the system refused a key that looked fine. */
export function refusalReason(accelerator: string, host: Pick<ShortcutHost, "platform" | "trustedForMediaKeys">): ShortcutProblem {
  return host.platform === "darwin" && isMediaKey(accelerator) && !host.trustedForMediaKeys() ? "needs-accessibility" : "taken";
}

/**
 * Registers the race shortcuts in order (Borduro's own first) and returns those that could not be registered, with
 * the reason. A remote key that repeats an earlier one is reported as reserved rather than registered twice.
 */
export function registerShortcuts(
  entries: readonly { role: ShortcutRole; accelerator: string; run: () => void }[],
  host: ShortcutHost,
): ShortcutFailure[] {
  const failures: ShortcutFailure[] = [];
  const done: string[] = [];
  for (const { role, accelerator, run } of entries) {
    const fail = (problem: ShortcutProblem) => failures.push({ role, accelerator, problem });
    if (!canonicalAccelerator(accelerator)) {
      fail("invalid");
      continue;
    }
    if (done.some((earlier) => sameShortcut(earlier, accelerator, host.platform))) {
      fail("reserved");
      continue;
    }
    let ok: boolean;
    try {
      ok = host.register(accelerator, run);
    } catch {
      fail("invalid");
      continue;
    }
    if (ok) done.push(accelerator);
    else fail(refusalReason(accelerator, host));
  }
  return failures;
}

/** A key press as the browser reports it (KeyboardEvent). */
export interface KeyPress {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

const EVENT_KEYS: Readonly<Record<string, string>> = {
  MediaPlayPause: "MediaPlayPause",
  MediaTrackNext: "MediaNextTrack",
  MediaTrackPrevious: "MediaPreviousTrack",
  MediaStop: "MediaStop",
  AudioVolumeUp: "VolumeUp",
  AudioVolumeDown: "VolumeDown",
  AudioVolumeMute: "VolumeMute",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  " ": "Space",
  Enter: "Enter",
  Tab: "Tab",
  Escape: "Escape",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  PrintScreen: "PrintScreen",
};
const NUMPAD: Readonly<Record<string, string>> = {
  NumpadDecimal: "numdec", NumpadAdd: "numadd", NumpadSubtract: "numsub", NumpadMultiply: "nummult", NumpadDivide: "numdiv",
};

/** The accelerator for a key press, or undefined for a modifier pressed alone or a key Electron cannot hold. */
export function acceleratorFromKey(press: KeyPress, platform: string): string | undefined {
  let key: string | undefined = EVENT_KEYS[press.key];
  if (!key && press.code) {
    const pad = /^Numpad(\d)$/.exec(press.code);
    key = pad ? `num${pad[1]}` : NUMPAD[press.code];
  }
  if (!key && /^F\d{1,2}$/.test(press.key)) key = keyName(press.key);
  // Letters and digits as labelled on the keyboard; with Shift held, from the key's position instead.
  if (!key && /^[a-z0-9]$/i.test(press.key)) key = press.key.toUpperCase();
  if (!key && press.code) key = /^Key([A-Z])$/.exec(press.code)?.[1] ?? /^Digit(\d)$/.exec(press.code)?.[1];
  if (!key && press.key.length === 1 && PUNCTUATION.has(press.key)) key = press.key === "+" ? "Plus" : press.key;
  if (!key) return undefined;
  const mods = [
    press.metaKey && (platform === "darwin" ? "Command" : "Super"),
    press.ctrlKey && "Control",
    press.altKey && "Alt",
    press.shiftKey && "Shift",
  ].filter((mod): mod is string => typeof mod === "string");
  return canonicalAccelerator([...mods, key].join("+"));
}
