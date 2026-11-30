import type { CriticalPowerModel } from "../engine/criticalPower";
import { decide, type CoachFacts, type RaceSituation } from "./decide";
import { SYSTEM_PROMPT, buildUserMessage } from "./prompt";

/** Interface minimale d'un modele de langage : facile a simuler dans les tests. */
export interface Llm {
  complete(input: { system: string; user: string }): Promise<string>;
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

/**
 * Implementation Anthropic (Haiku). La cle ne doit JAMAIS etre dans l'application cliente :
 * en produit, cet appel passe par ton serveur, qui verifie l'abonnement.
 */
export class AnthropicLlm implements Llm {
  constructor(
    private readonly apiKey: string,
    private readonly modelId = "claude-haiku-5-5",
  ) {}

  async complete({ system, user }: { system: string; user: string }): Promise<string> {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.modelId,
        max_tokens: 150,
        system,
        messages: [{ role: "user", content: user }],
      }),
    });
    if (!res.ok) throw new Error(`Erreur API ${res.status}`);
    const data = (await res.json()) as { content?: { type: string; text?: string }[] };
    return data.content?.find((c) => c.type === "text")?.text ?? "";
  }
}
