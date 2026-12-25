import { describe, expect, it } from "vitest";
import { chooseVoice, isRoboticVoice, rankVoices, systemVoiceLabel, type VoiceInfo } from "../app/renderer/src/race/voices";
import { DEFAULT_NEURAL_VOICE, NEURAL_VOICES, neuralUsable, neuralVoicesFor, statusFor, voiceForLanguage, type VoiceStatus } from "../app/shared/neuralVoice";

const voice = (name: string, lang: string, extra: Partial<VoiceInfo> = {}): VoiceInfo => ({
  name,
  lang,
  localService: true,
  default: false,
  ...extra,
});

/** Voices listed by Electron on a French macOS, in the system order. */
const MAC_FR = [
  voice("Thomas", "fr-FR", { default: true }),
  voice("Albert", "en-US"),
  voice("Amélie", "fr-CA"),
  voice("Bulles", "en-US"),
  voice("Daniel", "en-GB"),
  voice("Eddy (français (France))", "fr-FR"),
  voice("Flo (anglais (États-Unis))", "en-US"),
  voice("Grandpa (français (France))", "fr-FR"),
  voice("Jacques", "fr-FR"),
  voice("Murmure", "en-US"),
  voice("Samantha", "en-US"),
  voice("Zarvox", "en-US"),
];

describe("voice ranking", () => {
  it("picks a natural voice of the main region and keeps robotic ones last", () => {
    const fr = rankVoices(MAC_FR, "fr").map((v) => v.name);
    expect(fr[0]).toBe("Thomas");
    expect(fr.indexOf("Eddy (français (France))")).toBeGreaterThan(fr.indexOf("Amélie"));
    expect(fr.every((name) => MAC_FR.find((v) => v.name === name)?.lang.startsWith("fr"))).toBe(true);

    const en = rankVoices(MAC_FR, "en").map((v) => v.name);
    expect(en[0]).toBe("Samantha");
    expect(en.slice(-5).sort()).toEqual(["Albert", "Bulles", "Flo (anglais (États-Unis))", "Murmure", "Zarvox"]);
  });

  it("prefers a downloaded premium or neural voice", () => {
    const voices = [...MAC_FR, voice("Audrey (Premium)", "fr-FR"), voice("Microsoft Denise Online (Natural) - French (France)", "fr-FR", { localService: false })];
    const fr = rankVoices(voices, "fr").map((v) => v.name);
    expect(fr.slice(0, 2)).toEqual(["Audrey (Premium)", "Microsoft Denise Online (Natural) - French (France)"]);
  });

  it("recognizes novelty voices under their French and English names", () => {
    for (const name of ["Bubbles", "Bulles", "Good News", "Bonnes nouvelles", "Eddy (English (US))", "Shelley (français (France))"]) {
      expect(isRoboticVoice(voice(name, "en-US")), name).toBe(true);
    }
    for (const name of ["Thomas", "Florence", "Samantha", "Audrey (Premium)"]) {
      expect(isRoboticVoice(voice(name, "fr-FR")), name).toBe(false);
    }
  });
});

describe("the name of a system voice", () => {
  it("leaves out the language that Windows writes in English", () => {
    expect(systemVoiceLabel("Microsoft Hortense - French (France)", "fr")).toBe("Microsoft Hortense");
    expect(systemVoiceLabel("Microsoft Hortense Desktop - French", "fr")).toBe("Microsoft Hortense Desktop");
    expect(systemVoiceLabel("Audrey (premium)", "fr")).toBe("Audrey (premium)");
    expect(systemVoiceLabel("Microsoft David - English (United States)", "en")).toBe("Microsoft David - English (United States)");
  });
});

describe("voice choice with the natural voice", () => {
  const mac = MAC_FR;

  it("speaks with the language's natural voice when it is ready and nothing is chosen", () => {
    expect(chooseVoice("", "fr", true, mac)).toEqual({ kind: "neural", id: DEFAULT_NEURAL_VOICE.fr });
    expect(chooseVoice("", "en", true, mac)).toEqual({ kind: "neural", id: DEFAULT_NEURAL_VOICE.en });
  });

  it("falls back to the best system voice while the natural voice is not ready", () => {
    expect(chooseVoice("", "fr", false, mac)).toEqual({ kind: "system", name: "Thomas" });
    expect(chooseVoice("neural:M3", "fr", false, mac)).toEqual({ kind: "system", name: "Thomas" });
  });

  it("keeps a chosen natural voice, and ignores an unknown one", () => {
    expect(chooseVoice("neural:F3", "en", true, mac)).toEqual({ kind: "neural", id: "neural:F3" });
    expect(chooseVoice("neural:Z9", "en", true, mac)).toEqual({ kind: "system", name: "Samantha" });
  });

  it("keeps a chosen system voice even when the natural voice is ready", () => {
    expect(chooseVoice("Jacques", "fr", true, mac)).toEqual({ kind: "system", name: "Jacques" });
  });

  it("treats a system voice that is no longer installed as automatic", () => {
    expect(chooseVoice("Audrey (Premium)", "fr", true, mac)).toEqual({ kind: "neural", id: DEFAULT_NEURAL_VOICE.fr });
    expect(chooseVoice("Audrey (Premium)", "fr", false, mac)).toEqual({ kind: "system", name: "Thomas" });
  });

  it("returns a system choice without a name when the system has no voice for the language", () => {
    expect(chooseVoice("", "fr", false, [])).toEqual({ kind: "system" });
  });

  it("lists the language's default natural voice first, then the others", () => {
    expect(neuralVoicesFor("fr")[0]?.id).toBe(DEFAULT_NEURAL_VOICE.fr);
    expect(neuralVoicesFor("en")[0]?.id).toBe(DEFAULT_NEURAL_VOICE.en);
    expect(neuralVoicesFor("en")).toHaveLength(NEURAL_VOICES.filter((v) => v.languages.includes("en")).length);
  });

  it("counts the natural voice usable only when downloaded and its engine has not failed", () => {
    expect(neuralUsable(undefined)).toBe(false);
    expect(neuralUsable({ model: "ready", engine: "idle" })).toBe(true);
    expect(neuralUsable({ model: "ready", engine: "ready" })).toBe(true);
    expect(neuralUsable({ model: "ready", engine: "failed" })).toBe(false);
    expect(neuralUsable({ model: "ready", engine: "unavailable" })).toBe(false);
    expect(neuralUsable({ model: "downloading", engine: "idle", percent: 40 })).toBe(false);
    expect(neuralUsable({ model: "failed", engine: "idle" })).toBe(false);
  });
});

it("offers each Pocket voice only in its own language", () => {
  expect(neuralVoicesFor("fr").filter(v => v.engine === "pocket").map(v => v.id)).toEqual(["neural:pocket-estelle"]);
  expect(neuralVoicesFor("en").filter(v => v.engine === "pocket").map(v => v.id)).toEqual(["neural:pocket-alba"]);
  expect(chooseVoice("neural:pocket-estelle", "en", true, [])).toEqual({ kind: "system" });
});

it("checks the selected model and engine independently of the automatic voice", () => {
  const status: VoiceStatus = {
    models: { supertonic: { model: "ready" }, "pocket-fr": { model: "ready" }, "pocket-en": { model: "missing" } },
    engines: { supertonic: { engine: "failed" }, pocket: { engine: "idle" } },
  };
  expect(neuralUsable(statusFor(status, ""))).toBe(false);
  expect(neuralUsable(statusFor(status, "neural:pocket-estelle"))).toBe(true);
  expect(neuralUsable(statusFor(status, "neural:pocket-alba"))).toBe(false);
  expect(voiceForLanguage("neural:pocket-estelle", "en")).toBe("");
  expect(voiceForLanguage("neural:pocket-estelle", "fr")).toBe("neural:pocket-estelle");
});
