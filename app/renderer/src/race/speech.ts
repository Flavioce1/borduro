/**
 * Reads the coach's advice aloud locally (Web Speech API, no dependencies).
 * Cancels the previous sentence when a new question comes in.
 */
import { getLanguage, type Language } from "../../../shared/i18n";

const SPEECH_LANG: Record<Language, string> = { en: "en-US", fr: "fr-FR" };
const cachedVoices = new Map<Language, SpeechSynthesisVoice>();

/** A voice for the language, local first (works offline and answers faster). */
function pickVoice(language: Language): SpeechSynthesisVoice | undefined {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return undefined;
  const cached = cachedVoices.get(language);
  if (cached) return cached;
  const matches = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith(language));
  const voice = matches.find((v) => v.localService) ?? matches[0];
  if (voice) cachedVoices.set(language, voice);
  return voice;
}

export function speak(text: string): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const clean = text.trim();
  if (!clean) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    const language = getLanguage();
    utterance.lang = SPEECH_LANG[language];
    utterance.rate = 1.05;
    const voice = pickVoice(language);
    if (voice) utterance.voice = voice;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Speech is optional: never disrupt the race screen.
  }
}

export function stopSpeech(): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore
  }
}
