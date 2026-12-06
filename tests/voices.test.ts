import { describe, expect, it } from "vitest";
import { isRoboticVoice, rankVoices, type VoiceInfo } from "../app/renderer/src/race/voices";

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
