/**
 * Lecture vocale locale des conseils du coach (Web Speech API, zero dependance).
 * Annule la phrase precedente si une nouvelle question arrive.
 */
let cachedVoice: SpeechSynthesisVoice | undefined;

function pickFrenchVoice(): SpeechSynthesisVoice | undefined {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return undefined;
  if (cachedVoice) return cachedVoice;
  const voices = window.speechSynthesis.getVoices();
  cachedVoice =
    voices.find((v) => v.lang.toLowerCase().startsWith("fr") && v.localService) ??
    voices.find((v) => v.lang.toLowerCase().startsWith("fr"));
  return cachedVoice;
}

export function speak(text: string): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const clean = text.trim();
  if (!clean) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = "fr-FR";
    utterance.rate = 1.05;
    const voice = pickFrenchVoice();
    if (voice) utterance.voice = voice;
    window.speechSynthesis.speak(utterance);
  } catch {
    // La synthese vocale est optionnelle : ne jamais perturber l'ecran de course.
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
