import { afterEach, describe, expect, it, vi } from "vitest";
import { keyLabel } from "../app/renderer/src/shortcuts";
import { setLanguage } from "../app/shared/i18n";
import {
  acceleratorFromKey,
  BUILTIN_SHORTCUTS,
  canonicalAccelerator,
  registerShortcuts,
  remoteKeyProblem,
  sameShortcut,
  typesText,
  type KeyPress,
  type ShortcutHost,
} from "../app/shared/shortcuts";

const press = (key: string, extra: Partial<KeyPress> = {}): KeyPress => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...extra });

describe("accelerators", () => {
  it("spells an accelerator one way, and rejects what Electron would not take", () => {
    expect(canonicalAccelerator("shift+cmdorctrl+a")).toBe("CommandOrControl+Shift+A");
    expect(canonicalAccelerator("Option+Return")).toBe("Alt+Enter");
    expect(canonicalAccelerator("mediaplaypause")).toBe("MediaPlayPause");
    expect(canonicalAccelerator("F24")).toBe("F24");
    for (const bad of ["", "Shift", "F25", "Ctrl+Ctrl+A", "A+B", "Hyper+A", "Shift+", 12, undefined]) {
      expect(canonicalAccelerator(bad)).toBeUndefined();
    }
  });

  it("compares keys as the system sees them", () => {
    expect(sameShortcut("CommandOrControl+Shift+A", "Command+Shift+A", "darwin")).toBe(true);
    expect(sameShortcut("CommandOrControl+Shift+A", "Command+Shift+A", "win32")).toBe(false);
    expect(sameShortcut("CommandOrControl+Shift+A", "Shift+Control+A", "win32")).toBe(true);
  });

  it("refuses Borduro's own shortcuts for the remote", () => {
    expect(remoteKeyProblem("Command+Shift+V", "darwin")).toBe("reserved");
    expect(remoteKeyProblem("Control+Shift+E", "win32")).toBe("reserved");
    expect(remoteKeyProblem("Control+Shift+E", "darwin")).toBeUndefined();
    expect(remoteKeyProblem("MediaPlayPause", "darwin")).toBeUndefined();
    expect(remoteKeyProblem("Hyper+X", "darwin")).toBe("invalid");
  });

  it("knows which keys type text", () => {
    expect(typesText("A")).toBe(true);
    expect(typesText("Shift+Space")).toBe(true);
    expect(typesText("Control+A")).toBe(false);
    expect(typesText("MediaPlayPause")).toBe(false);
    expect(typesText("F13")).toBe(false);
  });
});

describe("a key pressed in the picker", () => {
  it("reads media and volume keys, the way remotes send them", () => {
    expect(acceleratorFromKey(press("MediaPlayPause"), "darwin")).toBe("MediaPlayPause");
    expect(acceleratorFromKey(press("MediaTrackNext"), "win32")).toBe("MediaNextTrack");
    expect(acceleratorFromKey(press("AudioVolumeUp"), "win32")).toBe("VolumeUp");
  });

  it("reads keys with modifiers, per platform", () => {
    expect(acceleratorFromKey(press("k", { metaKey: true, shiftKey: true }), "darwin")).toBe("Command+Shift+K");
    expect(acceleratorFromKey(press("k", { metaKey: true }), "win32")).toBe("Super+K");
    // With Shift held the key reads "!", the position still says which key it was.
    expect(acceleratorFromKey(press("!", { code: "Digit1", ctrlKey: true, shiftKey: true }), "win32")).toBe("Control+Shift+1");
    expect(acceleratorFromKey(press("F13"), "darwin")).toBe("F13");
    expect(acceleratorFromKey(press("ArrowDown"), "darwin")).toBe("Down");
    expect(acceleratorFromKey(press(" "), "darwin")).toBe("Space");
    expect(acceleratorFromKey(press("+", { code: "NumpadAdd" }), "darwin")).toBe("numadd");
  });

  it("waits for a key when only a modifier is pressed, and ignores keys Electron cannot hold", () => {
    expect(acceleratorFromKey(press("Shift", { shiftKey: true }), "darwin")).toBeUndefined();
    expect(acceleratorFromKey(press("Meta", { metaKey: true }), "darwin")).toBeUndefined();
    expect(acceleratorFromKey(press("BrowserBack"), "win32")).toBeUndefined();
  });
});

describe("the name of a key", () => {
  afterEach(() => {
    setLanguage("en");
    vi.unstubAllGlobals();
  });

  it("is the one a French keyboard has, once the rider chose French", () => {
    vi.stubGlobal("window", { coach: { platform: "win32" } });
    setLanguage("fr");
    const label = (key: string, extra?: Partial<KeyPress>) => keyLabel(acceleratorFromKey(press(key, extra), "win32") ?? "");
    const keys = ["Enter", "Backspace", "Delete", "Insert", "Home", "End", "PageUp", "PageDown", "PrintScreen", " ", "+", "F13", "MediaTrackNext"];
    expect(keys.map((key) => label(key))).toEqual([
      "Entrée", "Retour arrière", "Suppr", "Inser", "Début", "Fin", "Page précédente", "Page suivante", "Impr. écran", "Barre d’espace", "+", "F13", "Piste suivante",
    ]);
    expect(label("5", { code: "Numpad5" })).toBe("Pavé numérique 5");
    expect(label("+", { code: "NumpadAdd", ctrlKey: true, shiftKey: true })).toBe("Ctrl Maj Pavé numérique +");
  });
});

describe("registering the race shortcuts", () => {
  const host = (refuse: string[] = [], trusted = true, platform = "darwin"): ShortcutHost & { held: string[] } => {
    const held: string[] = [];
    return {
      platform,
      held,
      register(accelerator) {
        if (accelerator === "Bad") throw new Error("Invalid accelerator");
        if (refuse.includes(accelerator)) return false;
        held.push(accelerator);
        return true;
      },
      trustedForMediaKeys: () => trusted,
    };
  };
  const own = Object.entries(BUILTIN_SHORTCUTS).map(([role, accelerator]) => ({ role: role as "attack", accelerator, run: () => undefined }));
  const remote = (accelerator: string, role: "remote-voice" | "remote-status" = "remote-voice") => ({ role, accelerator, run: () => undefined });

  it("registers Borduro's keys and the remote's", () => {
    const h = host();
    expect(registerShortcuts([...own, remote("F13"), remote("VolumeUp", "remote-status")], h)).toEqual([]);
    expect(h.held).toEqual([...Object.values(BUILTIN_SHORTCUTS), "F13", "VolumeUp"]);
  });

  it("says why a key could not be held", () => {
    expect(registerShortcuts([remote("MediaPlayPause")], host(["MediaPlayPause"], false))).toEqual([
      { role: "remote-voice", accelerator: "MediaPlayPause", problem: "needs-accessibility" },
    ]);
    expect(registerShortcuts([remote("MediaPlayPause")], host(["MediaPlayPause"], false, "win32"))).toEqual([
      { role: "remote-voice", accelerator: "MediaPlayPause", problem: "taken" },
    ]);
    expect(registerShortcuts([remote("F14")], host(["F14"]))).toEqual([{ role: "remote-voice", accelerator: "F14", problem: "taken" }]);
    expect(registerShortcuts([remote("Bad")], host())).toEqual([{ role: "remote-voice", accelerator: "Bad", problem: "invalid" }]);
  });

  it("never registers a remote key twice, nor over Borduro's own", () => {
    const h = host();
    const failures = registerShortcuts([...own, remote("Command+Shift+A"), remote("F13"), remote("f13", "remote-status")], h);
    expect(failures).toEqual([
      { role: "remote-voice", accelerator: "Command+Shift+A", problem: "reserved" },
      { role: "remote-status", accelerator: "f13", problem: "reserved" },
    ]);
    expect(h.held).toHaveLength(4);
  });
});
