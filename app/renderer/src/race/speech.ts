/**
 * Reads the coach's advice aloud locally (Web Speech API, no dependencies).
 * Cancels the previous sentence when a new question comes in.
 */
import { toSpokenText } from "../../../../src/coach/spoken";
import { getLanguage, type Language } from "../../../shared/i18n";
import { isRoboticVoice, rankVoices } from "./voices";

const SPEECH_LANG: Record<Language, string> = { en: "en-US", fr: "fr-FR" };
/** Close to a calm spoken pace: a touch quicker than the default, which drags on short sentences. */
const RATE = 1.04;

/** Voice chosen in Settings (its name); empty for the best available one. */
let preferredVoice = "";

const available = () => typeof window !== "undefined" && "speechSynthesis" in window;

/** Voices of the language that are worth offering, best first (novelty voices left out). */
export function voicesFor(language: Language = getLanguage()): SpeechSynthesisVoice[] {
  if (!available()) return [];
  return rankVoices(window.speechSynthesis.getVoices(), language).filter((voice) => !isRoboticVoice(voice));
}

/** Calls back when the system voices change (they load asynchronously at startup). */
export function onVoicesChanged(callback: () => void): () => void {
  if (!available()) return () => undefined;
  window.speechSynthesis.addEventListener("voiceschanged", callback);
  return () => window.speechSynthesis.removeEventListener("voiceschanged", callback);
}

export function setPreferredVoice(name: string): void {
  preferredVoice = name;
}

/** The chosen voice when it exists for the language, otherwise the best one. */
export function resolveVoice(language: Language = getLanguage(), name = preferredVoice): SpeechSynthesisVoice | undefined {
  if (!available()) return undefined;
  const ranked = rankVoices(window.speechSynthesis.getVoices(), language);
  return (name ? ranked.find((voice) => voice.name === name) : undefined) ?? ranked[0];
}

/** Speaks the text; `voiceName` overrides the chosen voice (the "Test" button of the picker). */
export function speak(text: string, voiceName?: string): void {
  if (!available()) return;
  const language = getLanguage();
  const clean = toSpokenText(text, language);
  if (!clean) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = SPEECH_LANG[language];
    utterance.rate = RATE;
    const voice = resolveVoice(language, voiceName ?? preferredVoice);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    }
    window.speechSynthesis.speak(utterance);
  } catch {
    // Speech is optional: never disrupt the race screen.
  }
}

export function stopSpeech(): void {
  if (!available()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore
  }
}
