import type { CoachRequest } from "../../src/coach/request";

/**
 * Envoie les faits au serveur et recoit la phrase du coach (streaming SSE ou JSON).
 * L'application ne connait que l'adresse du serveur et le jeton d'abonne : jamais la cle du modele.
 */
export interface PhraseResult {
  text?: string;
  error?: string;
  /** Duree totale de l'aller-retour, en millisecondes. */
  ms: number;
}

export async function phrase(
  request: CoachRequest,
  config: { serverUrl: string; token: string; timeoutMs?: number },
  onDelta?: (partialText: string) => void,
): Promise<PhraseResult> {
  const started = Date.now();
  try {
    const res = await fetch(`${config.serverUrl}/v1/phrase`, {
      method: "POST",
      signal: AbortSignal.timeout(config.timeoutMs ?? 4000),
      headers: {
        "content-type": "application/json",
        accept: onDelta ? "text/event-stream, application/json" : "application/json",
        authorization: `Bearer ${config.token}`,
      },
      body: JSON.stringify(request),
    });

    const contentType = res.headers.get("content-type") ?? "";
    if (res.ok && contentType.includes("text/event-stream") && res.body) {
      const decoder = new TextDecoder();
      let buffer = "";
      let accumulated = "";
      let finalText: string | undefined;
      let streamError: string | undefined;

      const reader = res.body.getReader();
      try {
        while (true) {
          const { done, value: chunk } = await reader.read();
          if (done) break;
          buffer += decoder.decode(chunk, { stream: true });
          let splitAt = buffer.indexOf("\n\n");
          while (splitAt !== -1) {
            const block = buffer.slice(0, splitAt);
            buffer = buffer.slice(splitAt + 2);
            splitAt = buffer.indexOf("\n\n");

            const lines = block.split("\n");
            const eventName = lines.find((l) => l.startsWith("event:"))?.slice(6).trim();
            const dataRaw = lines.find((l) => l.startsWith("data:"))?.slice(5).trim();
            if (!dataRaw) continue;
            try {
              const payload = JSON.parse(dataRaw) as { delta?: string; text?: string; error?: string };
              if (eventName === "delta" && payload.delta) {
                accumulated += payload.delta;
                onDelta?.(accumulated);
              } else if (eventName === "done" && payload.text) {
                finalText = payload.text;
              } else if (eventName === "error" && payload.error) {
                streamError = payload.error;
              }
            } catch {
              // Ignore bloc mal forme
            }
          }
        }
      } finally {
        reader.releaseLock();
      }
      const text = (finalText ?? accumulated).trim();
      if (text) return { text, ms: Date.now() - started };
      return { error: streamError ?? "Réponse vide du serveur", ms: Date.now() - started };
    }

    let body: { text?: string; error?: string } = {};
    try {
      body = (await res.json()) as { text?: string; error?: string };
    } catch {
      // Un proxy ou pare-feu peut renvoyer du HTML (ex. 502/504) au lieu de JSON.
    }
    if (!res.ok || !body.text) return { error: body.error ?? `Erreur ${res.status}`, ms: Date.now() - started };
    return { text: body.text, ms: Date.now() - started };
  } catch (e) {
    const timeout = e instanceof Error && e.name === "TimeoutError";
    return { error: timeout ? "Serveur trop lent" : "Serveur injoignable", ms: Date.now() - started };
  }
}
