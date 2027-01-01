import { validateCoachRequest } from "../../src/coach/request";
import { usedInRace, type Settings } from "../shared/settings";
import { phrase, type PhraseResult } from "./coachClient";
import { phraseLive } from "./directLlm";

/** Has a question of the race window phrased, by the Borduro server or the rider's own model (API key or local model). */
export async function phraseInRace(request: unknown, settings: Settings, onDelta?: (partialText: string) => void): Promise<PhraseResult> {
  const mode = settings.aiMode;
  // Without an AI that answers during a race, the race window keeps the computed answer and does not ask: nothing may
  // leave from here either.
  if (!usedInRace(mode)) return { error: "No AI", ms: 0 };
  // Validate the request here too: only valid facts leave the computer.
  const valid = validateCoachRequest(request);
  return mode === "server" ? phrase(valid, settings, onDelta) : phraseLive(valid, mode, settings, onDelta);
}
