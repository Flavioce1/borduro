import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, normalizeSettings } from "../app/shared/settings";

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
