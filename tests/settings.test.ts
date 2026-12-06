import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, normalizeSettings, pushRecentKm } from "../app/shared/settings";

describe("normalizeSettings", () => {
  it("returns the default settings for a missing or corrupted file", () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings("garbage")).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps valid values", () => {
    const s = normalizeSettings({ safety: 0.9, attackDeltaW: 80, serverUrl: "https://coach.example.com/", token: " abc ", setupDone: true });
    expect(s).toMatchObject({ safety: 0.9, attackDeltaW: 80, serverUrl: "https://coach.example.com", token: "abc", setupDone: true });
  });

  it("replaces out-of-range values instead of using them", () => {
    const s = normalizeSettings({ safety: 0.3, attackDeltaW: 5000, serverUrl: "ftp://intruder", weightKg: 12, profileDays: 42 });
    expect(s.safety).toBe(0.95);
    expect(s.attackDeltaW).toBe(100);
    expect(s.serverUrl).toBe(DEFAULT_SETTINGS.serverUrl);
    expect(s.weightKg).toBeUndefined();
    expect(s.profileDays).toBe(90);
  });

  it("keeps the profile and in-race UI options", () => {
    const s = normalizeSettings({ profileDays: 0, weightKg: 71.44, theme: "dark", voiceEnabled: false, raceDark: true, autoStartRace: true, startMode: "ride" });
    expect(s).toMatchObject({ profileDays: 0, weightKg: 71.4, theme: "dark", voiceEnabled: false, raceDark: true, autoStartRace: true, startMode: "ride" });
    expect(normalizeSettings({ startMode: "sprint" }).startMode).toBe("race");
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
