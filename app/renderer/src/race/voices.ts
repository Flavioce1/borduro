/**
 * Ranks the system voices so the coach sounds as human as possible without any setting:
 * premium or neural voices first, then the regular natural voices of the language,
 * and never the novelty or robotic voices that macOS also lists. Borduro's own neural voice
 * (app/shared/neuralVoice.ts) comes before all of them when it is downloaded: see chooseVoice.
 */
import type { Language } from "../../../shared/i18n";
import { DEFAULT_NEURAL_VOICE, isNeuralVoiceId, neuralVoice } from "../../../shared/neuralVoice";

/** The fields of SpeechSynthesisVoice used here, so the ranking can be tested without a browser. */
export interface VoiceInfo {
  name: string;
  lang: string;
  localService: boolean;
  default: boolean;
}

/** Region whose accent is the reference for each language. */
const MAIN_REGION: Record<Language, string[]> = { en: ["en-us", "en-gb"], fr: ["fr-fr"] };

/** Downloaded high-quality voices: "Audrey (Premium)", "Thomas (amélioré)", "Microsoft Denise Online (Natural)". */
const HIGH_QUALITY = /premium|enhanced|amélior|neural|natural|naturel|siri/i;

/** Regular voices that already sound natural (macOS, Windows, Linux). */
const NATURAL = /^(microsoft )?(thomas|amélie|audrey|aurélie|marie|daniel|samantha|alex|ava|allison|susan|tom|evan|zoe|nathan|joelle|serena|karen|moira|tessa|hortense|julie|paul|denise|henri|eloise|jenny|guy|aria|david|zira|mark|google)\b/i;

/**
 * macOS novelty voices, under their English and French names, and the Eloquence voices
 * (Eddy, Flo, Grandma…), which sound synthetic.
 */
const ROBOTIC = /^(albert|bad news|mauvaises nouvelles|bahh|bells|cloches|boing|bubbles|bulles|cellos|violoncelles|deranged|good news|bonnes nouvelles|hysterical|jester|bouffon|organ|orgue|pipe organ|superstar|trinoids|trinoïdes|whisper|murmure|wobble|zarvox|fred|junior|ralph|kathy|bruce|victoria|agnes|princess|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;

export function voiceScore(voice: VoiceInfo, language: Language): number {
  const lang = voice.lang.toLowerCase().replace("_", "-");
  if (!lang.startsWith(language)) return -Infinity;
  let score = 0;
  if (ROBOTIC.test(voice.name)) score -= 100;
  if (HIGH_QUALITY.test(voice.name)) score += 60;
  if (NATURAL.test(voice.name)) score += 20;
  if (MAIN_REGION[language].includes(lang)) score += 15 - MAIN_REGION[language].indexOf(lang);
  // An offline voice answers at once and keeps working without network.
  if (voice.localService) score += 5;
  if (voice.default) score += 2;
  return score;
}

/** Voices of the language, best first. */
export function rankVoices<T extends VoiceInfo>(voices: readonly T[], language: Language): T[] {
  return voices
    .map((voice) => ({ voice, score: voiceScore(voice, language) }))
    .filter(({ score }) => score > -Infinity)
    .sort((a, b) => b.score - a.score || a.voice.name.localeCompare(b.voice.name, language))
    .map(({ voice }) => voice);
}

/** A system voice as the rider reads it: Windows ends the name with the language, in English ("Microsoft Hortense - French (France)"). */
export const systemVoiceLabel = (name: string, language: Language) => (language === "en" ? name : name.replace(/ - .*$/, ""));

/** True when the voice is one of the downloaded high-quality ones. */
export const isHighQualityVoice = (voice: VoiceInfo) => HIGH_QUALITY.test(voice.name);

/** True for a novelty or robotic voice, which the voice picker leaves out. */
export const isRoboticVoice = (voice: VoiceInfo) => ROBOTIC.test(voice.name);

/** Which voice reads a sentence: a neural voice (by id) or a system voice (by name). */
export type VoiceChoice = { kind: "neural"; id: string } | { kind: "system"; name?: string };

/**
 * The voice for a sentence, from the setting and what is available, never failing:
 * - automatic (empty setting): the language's neural voice when it is ready, otherwise the best system voice;
 * - a neural voice: itself when ready, otherwise the best system voice (silently, the Settings say why);
 * - a system voice: itself when it is installed, otherwise as automatic.
 */
export function chooseVoice<T extends VoiceInfo>(
  setting: string,
  language: Language,
  neuralReady: boolean,
  systemVoices: readonly T[],
): VoiceChoice {
  const bestSystem = (): VoiceChoice => {
    const system = rankVoices(systemVoices, language)[0];
    return system ? { kind: "system", name: system.name } : { kind: "system" };
  };
  if (isNeuralVoiceId(setting)) return neuralReady && neuralVoice(setting)?.languages.includes(language) ? { kind: "neural", id: setting } : bestSystem();
  if (setting && systemVoices.some((voice) => voice.name === setting)) return { kind: "system", name: setting };
  return neuralReady ? { kind: "neural", id: DEFAULT_NEURAL_VOICE[language] } : bestSystem();
}
