import type { CriticalPowerModel } from "../engine/criticalPower";
import { decide, type CoachFacts, type RaceSituation } from "./decide";
import { SYSTEM_PROMPT, buildUserMessage } from "./prompt";

/** Minimal language model interface: easy to fake in tests. */
export interface Llm {
  /** `signal`: nobody waits for the answer any more, so the model can stop writing it. */
  complete(input: LlmInput): Promise<string>;
  completeStream?(input: LlmInput, onDelta: (chunk: string) => void): Promise<string>;
}

export interface LlmInput {
  system: string;
  user: string;
  signal?: AbortSignal;
}

export interface CoachAnswer {
  facts: CoachFacts;
  text: string;
}

export async function askCoach(
  llm: Llm,
  model: CriticalPowerModel,
  situation: RaceSituation,
  targetPower: number,
): Promise<CoachAnswer> {
  const facts = decide(model, situation, targetPower);
  const text = await llm.complete({ system: SYSTEM_PROMPT, user: buildUserMessage(facts) });
  return { facts, text: text.trim() };
}
