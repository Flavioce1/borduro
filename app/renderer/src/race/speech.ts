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

/** The sentence being read, if any: the interface sounds stay silent meanwhile (see sfx/sfx.ts). */
let current: SpeechSynthesisUtterance | undefined;
let currentSince = 0;
const activityListeners = new Set<(speaking: boolean) => void>();
/** The system voice takes a moment to start: until then `speechSynthesis.speaking` is still false. */
const START_GRACE_MS = 1500;

function setCurrent(utterance: SpeechSynthesisUtterance | undefined): void {
  const was = current !== undefined;
  current = utterance;
  currentSince = utterance ? Date.now() : 0;
  if (was !== (utterance !== undefined)) activityListeners.forEach((cb) => cb(utterance !== undefined));
}

/** True while the coach is speaking, or about to. */
export function isSpeaking(): boolean {
  if (!current) return false;
  if (!available()) return false;
  const synth = window.speechSynthesis;
  if (synth.speaking || synth.pending || Date.now() - currentSince < START_GRACE_MS) return true;
  // The end event was lost (it happens when the system voice is interrupted): forget the sentence.
  setCurrent(undefined);
  return false;
}

/** Calls back when the coach starts or stops speaking. */
export function onSpeechActivity(callback: (speaking: boolean) => void): () => void {
  activityListeners.add(callback);
  return () => activityListeners.delete(callback);
}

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
    const done = () => {
      if (current === utterance) setCurrent(undefined);
    };
    utterance.onend = done;
    utterance.onerror = done;
    setCurrent(utterance);
    window.speechSynthesis.speak(utterance);
  } catch {
    setCurrent(undefined);
    // Speech is optional: never disrupt the race screen.
  }
}

export function stopSpeech(): void {
  setCurrent(undefined);
  if (!available()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore
  }
}
