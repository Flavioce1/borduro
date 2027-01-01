import { afterEach, describe, expect, it, vi } from "vitest";
import { phraseLive } from "../app/main/directLlm";
import { phraseInRace } from "../app/main/racePhrase";
import { Questions } from "../app/renderer/src/race/questions";
import { AI_MODES, DEFAULT_SETTINGS, usedInRace, type LiveAiMode, type Settings } from "../app/shared/settings";
import type { CoachRequest } from "../src/coach/request";

/** Grok answers too late for a race: nothing may be asked of it during one. */

const request: CoachRequest = { kind: "status", facts: { balancePercent: 82, cp: 230, profileLikelyLow: false } };
const keys: Settings = { ...DEFAULT_SETTINGS, anthropicKey: "k", grokKey: "k", openaiKey: "k", openaiModel: "m", localModel: "m" };

afterEach(() => vi.unstubAllGlobals());

function noNetwork() {
  const fetch = vi.fn(async () => Promise.reject(new TypeError("fetch failed")));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

/** The questions of a race window that still asks: the settings changed after it opened. */
function questionsWith(settings: Settings) {
  const phrase = vi.fn((asked: CoachRequest) => phraseInRace(asked, settings));
  vi.stubGlobal("window", { coach: { phrase } });
  const questions = new Questions({
    prepare: () => ({ kind: "ready", request, quickText: "Reserve at 82%." }),
    withoutRiders: (question) => question,
    elapsedS: () => 0,
    onChange: () => undefined,
    save: () => undefined,
    phrased: true,
  });
  return { questions, phrase };
}

describe("the modes that answer during a race", () => {
  it("are all of them but Grok", () => {
    expect(AI_MODES.filter(usedInRace)).toEqual(["server", "anthropic", "openai", "local"]);
  });

  it("are the only ones the race accepts, as the types tell (npm run typecheck)", () => {
    // @ts-expect-error: Grok does not answer during a race.
    const mode: LiveAiMode = "grok";
    // @ts-expect-error: nor can it be asked to.
    const ask = () => phraseLive(request, "grok", keys);
    expect([mode, typeof ask]).toEqual(["grok", "function"]);
  });

  it.each(AI_MODES)("sends something only when it answers during a race: %s", async (aiMode) => {
    const fetch = noNetwork();
    const result = await phraseInRace(request, { ...keys, aiMode });
    if (usedInRace(aiMode)) expect(fetch).toHaveBeenCalled();
    else {
      expect(fetch).not.toHaveBeenCalled();
      expect(result).toEqual({ error: "No AI", ms: 0 });
    }
  });
});

it.each(["none", "grok"] as const)("keeps the computed answer and never pauses the model: %s", async (aiMode) => {
  const fetch = noNetwork();
  const { questions, phrase } = questionsWith({ ...keys, aiMode });
  for (const question of ["status?", "and now?", "still fine?", "how am I doing?"]) {
    const exchange = await questions.ask(question);
    expect(exchange).toMatchObject({ quickText: "Reserve at 82%.", error: "No AI" });
    expect(exchange.text).toBeUndefined();
  }
  // A paused model would not have been asked the last ones.
  expect(phrase).toHaveBeenCalledTimes(4);
  expect(fetch).not.toHaveBeenCalled();
});
