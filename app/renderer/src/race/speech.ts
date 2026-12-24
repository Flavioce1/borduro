/**
 * Reads the coach's advice aloud, on this computer.
 *
 * Borduro's neural voice speaks when its model is downloaded (synthesized in a utility process of the main
 * process, played here); otherwise, or when it fails, the best system voice (Web Speech API) does, without a
 * word to the rider: the Settings show why. The order of what is said (one utterance at a time, a new one
 * cutting the current one, sentences prepared ahead) is in ./speechQueue.ts.
 */
import { speechChunks, splitSentences } from "../../../../src/coach/speechChunks";
import { toSpokenText } from "../../../../src/coach/spoken";
import { getLanguage, type Language } from "../../../shared/i18n";
import { neuralUsable, neuralVoice, statusFor, voiceForLanguage } from "../../../shared/neuralVoice";
import { neuralVoiceStatus, onNeuralVoiceStatus } from "./neuralVoiceState";
import { playPcm, preparePcmStream } from "./pcmPlayer";
import { FIRST_AUDIO_TIMEOUT_MS, SpeechQueue, type Engines, type PlayHandle, type SpeechEngine, type Utterance } from "./speechQueue";
import { chooseVoice, isRoboticVoice, rankVoices, type VoiceChoice } from "./voices";

const SPEECH_LANG: Record<Language, string> = { en: "en-US", fr: "fr-FR" };
/** Close to a calm spoken pace: a touch quicker than the default, which drags on short sentences. */
const RATE = 1.04;
/** The system voice takes a moment to start: until then `speechSynthesis.speaking` is still false. */
const START_GRACE_MS = 1500;
/** Generous speaking time per character (at rate 1) for the hard cap on a stuck system utterance. */
const MS_PER_CHAR = 90;
/** Extra margin above the estimated duration before cancelling a stuck system utterance. */
const MAX_DURATION_PAD_MS = 3000;

/** Voice chosen in Settings: a neural voice id, a system voice name, or empty for the best available one. */
let preferredVoice = "";

const activityListeners = new Set<(speaking: boolean) => void>();
const available = () => typeof window !== "undefined" && "speechSynthesis" in window;
/** Every voice of the computer, whatever its language. */
export const systemVoices = (): SpeechSynthesisVoice[] => (available() ? window.speechSynthesis.getVoices() : []);

/** A system voice reads one piece; `done` also settles if the system loses the end event (it happens when interrupted). */
function speakWithSystem(text: string, language: Language, voiceName: string | undefined): PlayHandle {
  const synth = window.speechSynthesis;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = SPEECH_LANG[language];
  utterance.rate = RATE;
  const voice = voiceName ? synth.getVoices().find((v) => v.name === voiceName) : undefined;
  if (voice) {
    utterance.voice = voice;
    utterance.lang = voice.lang;
  }
  let settle: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const maxDurationMs = START_GRACE_MS + (text.length * MS_PER_CHAR) / RATE + MAX_DURATION_PAD_MS;
  const started = Date.now();
  const watchdog = setInterval(() => {
    if (Date.now() - started > START_GRACE_MS && !synth.speaking && !synth.pending) finish();
  }, 250);
  const cancelSynth = () => {
    try {
      synth.cancel();
    } catch {
      // Ignore
    }
  };
  const hardCap = setTimeout(() => {
    finish();
    cancelSynth();
  }, maxDurationMs);
  const finish = () => {
    clearInterval(watchdog);
    clearTimeout(hardCap);
    settle();
  };
  utterance.onend = finish;
  utterance.onerror = finish;
  if (synth.speaking || synth.pending) synth.cancel();
  synth.speak(utterance);
  return {
    done,
    stop: () => {
      finish();
      cancelSynth();
    },
  };
}

const systemEngine = (language: Language, voiceName: string | undefined): SpeechEngine => ({
  prepare: async (text) => {
    if (!available()) throw new Error("No system voice");
    return () => speakWithSystem(text, language, voiceName);
  },
});

const neuralEngine = (language: Language, voice: string): SpeechEngine => ({
  prepare: async (text, signal) => {
    if (typeof AudioContext === "undefined") throw new Error("No audio output");
    if (neuralVoice(voice)?.engine === "pocket") {
      return preparePcmStream((chunk, end) => window.coach.streamNeural({ text, language, voice }, chunk, end), signal);
    }
    let cancel: (() => void) | undefined;
    const result = await window.coach.synthesizeNeural({ text, language, voice }, stop => {
      cancel = stop;
      if (signal.aborted) stop();
      else signal.addEventListener("abort", stop, { once: true });
    }).finally(() => {
      if (cancel) signal.removeEventListener("abort", cancel);
    });
    if (!result.ok) throw new Error(result.error);
    if ("streamed" in result) throw new Error("Expected complete audio");
    return () => playPcm(result.samples, result.sampleRate);
  },
});

/** The voice that would read a sentence now, for the given setting. */
export function resolveVoice(language: Language = getLanguage(), setting = preferredVoice): VoiceChoice {
  const id = voiceForLanguage(setting, language);
  return chooseVoice(id, language, neuralUsable(statusFor(neuralVoiceStatus(), id)), systemVoices());
}

function enginesFor(language: Language, setting: string): Engines {
  const choice = resolveVoice(language, setting);
  const bestSystem = rankVoices(systemVoices(), language)[0]?.name;
  if (choice.kind === "neural") {
    const loaded = statusFor(neuralVoiceStatus(), choice.id)?.engine === "ready";
    return {
      primary: neuralEngine(language, choice.id),
      fallback: systemEngine(language, bestSystem),
      ...(loaded && { firstAudioTimeoutMs: FIRST_AUDIO_TIMEOUT_MS }),
    };
  }
  return { primary: systemEngine(language, choice.name) };
}

/** The voice of the utterance being started (the Test button names its own). */
let nextVoice: string | undefined;

const queue = new SpeechQueue({
  engines: () => {
    const setting = nextVoice ?? preferredVoice;
    nextVoice = undefined;
    return enginesFor(getLanguage(), setting);
  },
  onActivity: (speaking) => activityListeners.forEach((cb) => cb(speaking)),
});

/** True while the coach is speaking, or about to (a sentence being synthesized counts). */
export function isSpeaking(): boolean {
  return queue.speaking;
}

/** Calls back when the coach starts or stops speaking. */
export function onSpeechActivity(callback: (speaking: boolean) => void): () => void {
  activityListeners.add(callback);
  return () => activityListeners.delete(callback);
}

/** System voices of the language that are worth offering, best first (novelty voices left out). */
export function voicesFor(language: Language = getLanguage()): SpeechSynthesisVoice[] {
  return rankVoices(systemVoices(), language).filter((voice) => !isRoboticVoice(voice));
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

/** Warm the selected voice on race entry and when a download makes it available. */
export function prepareVoice(): () => void {
  let prepared: string | undefined;
  const prepare = () => {
    const choice = resolveVoice();
    const id = choice.kind === "neural" ? choice.id : undefined;
    if (id && id !== prepared) window.coach.prepareNeuralVoice(id);
    prepared = id;
  };
  const off = onNeuralVoiceStatus(prepare);
  prepare();
  return off;
}

/** An answer read while it is still being written: sentences are added as they arrive. */
export interface SpokenStream {
  /** Adds text (whole sentences) to read after what was already added. */
  add(text: string): void;
  /** Nothing more will be added. */
  end(): void;
}

/** The text as the voice will read it, cut into pieces; only the first piece of an utterance is kept short. */
function pieces(text: string, first: boolean): string[] {
  const clean = toSpokenText(text, getLanguage());
  return first ? speechChunks(clean) : splitSentences(clean);
}

/** Starts reading an answer that streams in, interrupting what was being said. */
export function startSpeech(voice?: string): SpokenStream {
  nextVoice = voice;
  const utterance: Utterance = queue.start();
  let first = true;
  return {
    add: (text) => {
      const next = pieces(text, first);
      if (next.length) first = false;
      utterance.add(next);
    },
    end: () => utterance.end(),
  };
}

/** Speaks the text, interrupting what was being said; `voice` overrides the chosen voice (the "Test" button). */
export function speak(text: string, voice?: string): void {
  const stream = startSpeech(voice);
  stream.add(text);
  stream.end();
}

export function stopSpeech(): void {
  queue.stop();
}
