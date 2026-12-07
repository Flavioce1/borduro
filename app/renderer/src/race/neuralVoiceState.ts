import { useEffect, useState } from "react";
import type { NeuralVoiceStatus } from "../../../shared/neuralVoice";

/**
 * The window's copy of the neural voice status (download and engine), kept up to date by the main process.
 * The voice (speech.ts) reads it to choose an engine; Settings and the setup show it.
 */

let status: NeuralVoiceStatus | undefined;
let subscribed = false;
const listeners = new Set<(status: NeuralVoiceStatus) => void>();

function update(next: NeuralVoiceStatus): void {
  status = next;
  listeners.forEach((listener) => listener(next));
}

function subscribe(): void {
  if (subscribed || typeof window === "undefined" || !window.coach?.neuralVoiceStatus) return;
  subscribed = true;
  window.coach.onNeuralVoiceStatus(update);
  window.coach.neuralVoiceStatus().then(update, () => undefined);
}

/** The latest status, or undefined before the main process answered. */
export function neuralVoiceStatus(): NeuralVoiceStatus | undefined {
  subscribe();
  return status;
}

export function onNeuralVoiceStatus(listener: (status: NeuralVoiceStatus) => void): () => void {
  subscribe();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useNeuralVoiceStatus(): NeuralVoiceStatus | undefined {
  const [value, setValue] = useState(neuralVoiceStatus);
  useEffect(() => {
    setValue(neuralVoiceStatus());
    return onNeuralVoiceStatus(setValue);
  }, []);
  return value;
}
