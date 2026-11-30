import type { Llm } from "../src/coach/coach";

/**
 * Appel a Haiku. Ce fichier ne vit que sur le serveur : la cle API n'est jamais dans l'application.
 */
export class AnthropicLlm implements Llm {
  constructor(
    private readonly apiKey: string,
    private readonly modelId: string,
    private readonly timeoutMs = 4000,
  ) {}

  async complete({ system, user }: { system: string; user: string }): Promise<string> {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.modelId,
        max_tokens: 120,
        system,
        messages: [{ role: "user", content: user }],
      }),
    });
    if (!res.ok) throw new Error(`Erreur du modele ${res.status}`);
    const data = (await res.json()) as { content?: { type: string; text?: string }[] };
    return data.content?.find((c) => c.type === "text")?.text ?? "";
  }
}
