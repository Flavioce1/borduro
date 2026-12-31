import { describe, expect, it } from "vitest";
import { readAddress } from "../app/shared/address";
import { DEFAULT_SETTINGS, normalizeSettings, pushRecentKm, type Settings } from "../app/shared/settings";

describe("normalizeSettings", () => {
  it("returns the default settings for a missing or corrupted file", () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings("garbage")).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps valid values", () => {
    const s = normalizeSettings({ safety: 0.9, attackDeltaW: 80, serverUrl: "https://coach.example.com/", token: " abc ", setupDone: true });
    expect(s).toMatchObject({ safety: 0.9, attackDeltaW: 80, serverUrl: "https://coach.example.com", token: "abc", setupDone: true });
  });

  it("loads a file from before Grok with its defaults, and cleans what was typed", () => {
    const old: Partial<Settings> = { ...DEFAULT_SETTINGS, aiMode: "anthropic", anthropicKey: "sk-ant" };
    delete old.grokKey;
    delete old.grokModel;
    expect(normalizeSettings(old)).toEqual({ ...old, grokKey: "", grokModel: "grok-4.7" });
    expect(normalizeSettings({ aiMode: "grok", grokKey: " xai-\nabc ", grokModel: ` ${"m".repeat(300)}` })).toMatchObject({ aiMode: "grok", grokKey: "xai-abc", grokModel: "m".repeat(200) });
    expect(normalizeSettings({ aiMode: "grok-2", grokKey: 42, grokModel: " " })).toMatchObject({ aiMode: "none", grokKey: "", grokModel: "grok-4.7" });
  });

  it("replaces out-of-range values instead of using them", () => {
    const s = normalizeSettings({ safety: 0.3, attackDeltaW: 5000, serverUrl: "ftp://intruder", weightKg: 12, profileDays: 42 });
    expect(s.safety).toBe(0.95);
    expect(s.attackDeltaW).toBe(100);
    expect(s.serverUrl).toBe("");
    expect(s.weightKg).toBeUndefined();
    expect(s.profileDays).toBe(90);
  });

  it("keeps the two powers typed by the rider with their date, or neither", () => {
    const typedBests = { best5min: 320, best20min: 270, typedAtMs: Date.UTC(2026, 10, 20) };
    const read = (changes: object) => normalizeSettings({ typedBests: { ...typedBests, ...changes } }).typedBests;
    expect(read({})).toEqual(typedBests);
    expect(read({ best5min: 320.4, note: "x" })).toEqual(typedBests);
    // One alone, out of bounds, in the wrong order (or a digit too many) or without a date: no profile comes from them.
    for (const wrong of [{ best20min: undefined }, { best20min: 49 }, { best5min: 701 }, { best5min: "320" }, { best5min: 270 }, { best5min: 269.6 }, { best5min: 540 }, { typedAtMs: undefined }, { typedAtMs: 1e300 }]) {
      expect(read(wrong), JSON.stringify(wrong)).toBeUndefined();
    }
    expect(normalizeSettings({ typedBests: 320 }).typedBests).toBeUndefined();
  });

  it("keeps the profile and in-race UI options", () => {
    const s = normalizeSettings({ profileDays: 0, weightKg: 71.44, theme: "dark", voiceEnabled: false, raceDark: true, autoStartRace: true, startMode: "ride" });
    expect(s).toMatchObject({ profileDays: 0, weightKg: 71.4, theme: "dark", voiceEnabled: false, raceDark: true, autoStartRace: true, startMode: "ride" });
    expect(normalizeSettings({ startMode: "sprint" }).startMode).toBe("race");
  });
});

describe("addresses", () => {
  it("completes a missing scheme without changing the host", () => {
    expect(readAddress("api.mistral.ai/v1")).toEqual({ url: "https://api.mistral.ai/v1" });
    expect(readAddress(" https://coach.example.com// ")).toEqual({ url: "https://coach.example.com" });
    expect(readAddress("localhost:11434/v1")).toEqual({ url: "http://localhost:11434/v1" });
    expect(readAddress("127.0.0.1:8787")).toEqual({ url: "http://127.0.0.1:8787" });
    expect(readAddress("192.168.1.20:8787")).toEqual({ url: "http://192.168.1.20:8787" });
    expect(readAddress("nas.local:8787")).toEqual({ url: "http://nas.local:8787" });
  });

  it("refuses plain http outside the home network, and what is not an address", () => {
    expect(readAddress("http://api.example.com/v1")).toEqual({ problem: "insecure" });
    expect(readAddress("http://172.32.0.1")).toEqual({ problem: "insecure" });
    expect(readAddress("http://10.evil.com")).toEqual({ problem: "insecure" });
    for (const local of ["http://localhost:1234/v1", "http://[::1]:8787", "http://172.20.0.2:8787", "http://coach:8787", "http://nas.lan:8787", "http://100.101.2.3:8787"]) {
      expect(readAddress(local), local).toEqual({ url: local });
    }
    expect(readAddress("")).toEqual({ problem: "missing" });
    for (const bad of ["ftp://intruder", "mistral", "api mistral ai", "https://", "javascript:alert(1)"]) {
      expect(readAddress(bad), bad).toEqual({ problem: "invalid" });
    }
  });

  it("never replaces a provider's address by another provider's", () => {
    expect(normalizeSettings({ openaiBaseUrl: "api.mistral.ai/v1" }).openaiBaseUrl).toBe("https://api.mistral.ai/v1");
    expect(normalizeSettings({ openaiBaseUrl: "http://api.mistral.ai/v1" }).openaiBaseUrl).toBe("");
    expect(normalizeSettings({}).openaiBaseUrl).toBe(DEFAULT_SETTINGS.openaiBaseUrl);
  });
});

describe("interface sounds", () => {
  it("are on and quiet by default", () => {
    expect(normalizeSettings({})).toMatchObject({ sfxEnabled: true, sfxVolume: 0.4 });
  });

  it("keeps a valid choice", () => {
    expect(normalizeSettings({ sfxEnabled: false, sfxVolume: 0.756 })).toMatchObject({ sfxEnabled: false, sfxVolume: 0.76 });
    expect(normalizeSettings({ sfxVolume: 0 }).sfxVolume).toBe(0);
  });

  it("resets a volume out of range or of the wrong type", () => {
    expect(normalizeSettings({ sfxVolume: 3 }).sfxVolume).toBe(0.4);
    expect(normalizeSettings({ sfxVolume: -0.2 }).sfxVolume).toBe(0.4);
    expect(normalizeSettings({ sfxVolume: "loud", sfxEnabled: "yes" })).toMatchObject({ sfxEnabled: true, sfxVolume: 0.4 });
  });
});

describe("remembered sensors and distances", () => {
  it("keeps valid sensors and ignores the rest", () => {
    const s = normalizeSettings({ devices: { power: { id: "A0C7", name: "KICKR CORE A0C7" }, hr: { id: 3 } } });
    expect(s.devices).toEqual({ power: { id: "A0C7", name: "KICKR CORE A0C7" } });
  });

  it("keeps 4 recent distances, without duplicates, most recent first", () => {
    expect(pushRecentKm([20, 42.5, 10, 30], 10)).toEqual([10, 20, 42.5, 30]);
    expect(pushRecentKm([20, 42.5, 10, 30], 15.04)).toEqual([15, 20, 42.5, 10]);
    expect(normalizeSettings({ recentKm: [20, -3, "x", 42.5] }).recentKm).toEqual([20, 42.5]);
  });
});

describe("migration from the French build", () => {
  it("replaces the old fake-server token with the new one", () => {
    expect(normalizeSettings({ token: "jeton-de-dev" }).token).toBe("dev-token");
    expect(normalizeSettings({ token: "my-token" }).token).toBe("my-token");
  });
});

describe("coach alerts and handlebar remote", () => {
  it("has alerts on and no remote key by default, also for settings saved before they existed", () => {
    expect(normalizeSettings({ voiceEnabled: true, setupDone: true })).toMatchObject({ alertsEnabled: true, remoteVoiceKey: "", remoteStatusKey: "" });
  });

  it("keeps the choices, in Electron's spelling", () => {
    const s = normalizeSettings({ alertsEnabled: false, remoteVoiceKey: "mediaplaypause", remoteStatusKey: "shift+ctrl+f13" });
    expect(s).toMatchObject({ alertsEnabled: false, remoteVoiceKey: "MediaPlayPause", remoteStatusKey: "Control+Shift+F13" });
  });

  it("drops a key that is not one, and a status key that repeats the voice key", () => {
    expect(normalizeSettings({ alertsEnabled: "no", remoteVoiceKey: "Hyper+Q", remoteStatusKey: 42 })).toMatchObject({
      alertsEnabled: true, remoteVoiceKey: "", remoteStatusKey: "",
    });
    expect(normalizeSettings({ remoteVoiceKey: "VolumeUp", remoteStatusKey: "volumeup" })).toMatchObject({ remoteVoiceKey: "VolumeUp", remoteStatusKey: "" });
    expect(normalizeSettings({ remoteStatusKey: "F19" })).toMatchObject({ remoteVoiceKey: "", remoteStatusKey: "F19" });
  });
});
