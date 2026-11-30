import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, normalizeSettings, pushRecentKm } from "../app/shared/settings";

describe("normalizeSettings", () => {
  it("donne les reglages par defaut pour un fichier absent ou abime", () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings("n'importe quoi")).toEqual(DEFAULT_SETTINGS);
  });

  it("garde les valeurs valides", () => {
    const s = normalizeSettings({ safety: 0.9, attackDeltaW: 80, serverUrl: "https://coach.exemple.fr/", token: " abc ", setupDone: true });
    expect(s).toMatchObject({ safety: 0.9, attackDeltaW: 80, serverUrl: "https://coach.exemple.fr", token: "abc", setupDone: true });
  });

  it("remplace les valeurs hors bornes au lieu de les utiliser", () => {
    const s = normalizeSettings({ safety: 0.3, attackDeltaW: 5000, serverUrl: "ftp://pirate" });
    expect(s.safety).toBe(0.95);
    expect(s.attackDeltaW).toBe(100);
    expect(s.serverUrl).toBe(DEFAULT_SETTINGS.serverUrl);
  });
});

describe("capteurs et distances retenus", () => {
  it("garde les capteurs valides et ignore le reste", () => {
    const s = normalizeSettings({ devices: { power: { id: "A0C7", name: "KICKR CORE A0C7" }, hr: { id: 3 } } });
    expect(s.devices).toEqual({ power: { id: "A0C7", name: "KICKR CORE A0C7" } });
  });

  it("garde 4 distances recentes, sans doublon, la derniere en tete", () => {
    expect(pushRecentKm([20, 42.5, 10, 30], 10)).toEqual([10, 20, 42.5, 30]);
    expect(pushRecentKm([20, 42.5, 10, 30], 15.04)).toEqual([15, 20, 42.5, 10]);
    expect(normalizeSettings({ recentKm: [20, -3, "x", 42.5] }).recentKm).toEqual([20, 42.5]);
  });
});
