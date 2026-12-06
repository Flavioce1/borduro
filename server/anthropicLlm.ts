import type { Llm } from "../src/coach/coach";

/**
 * Appel a Haiku (normal ou streaming SSE). Ce fichier ne vit que sur le serveur :
 * la cle API n'est jamais dans l'application.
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

  async completeStream(
    { system, user }: { system: string; user: string },
    onDelta: (chunk: string) => void,
  ): Promise<string> {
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
        stream: true,
        system,
        messages: [{ role: "user", content: user }],
      }),
    });
    if (!res.ok || !res.body) throw new Error(`Erreur du modele ${res.status}`);

    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";

    const reader = res.body.getReader();
    try {
      while (true) {
        const { done, value: rawChunk } = await reader.read();
        if (done) break;
        buffer += decoder.decode(rawChunk, { stream: true });
        let splitAt = buffer.indexOf("\n\n");
        while (splitAt !== -1) {
          const block = buffer.slice(0, splitAt);
          buffer = buffer.slice(splitAt + 2);
          splitAt = buffer.indexOf("\n\n");

          const dataLine = block
            .split("\n")
            .find((line) => line.startsWith("data:"))
            ?.slice(5)
            .trim();
          if (!dataLine || dataLine === "[DONE]") continue;
          try {
            const event = JSON.parse(dataLine) as {
              type?: string;
              delta?: { type?: string; text?: string };
            };
            if (event.type === "content_block_delta" && event.delta?.type === "text_delta" && event.delta.text) {
              full += event.delta.text;
              onDelta(event.delta.text);
            }
          } catch {
            // Ignore les blocs SSE non JSON.
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
    return full.trim();
  }
}
