import type { CriticalPowerModel } from "../engine/criticalPower";
import { decide, type CoachFacts, type RaceSituation } from "./decide";
import { SYSTEM_PROMPT, buildUserMessage } from "./prompt";

/** Interface minimale d'un modele de langage : facile a simuler dans les tests. */
export interface Llm {
  complete(input: { system: string; user: string }): Promise<string>;
  completeStream?(input: { system: string; user: string }, onDelta: (chunk: string) => void): Promise<string>;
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
