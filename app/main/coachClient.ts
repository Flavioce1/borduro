import type { CoachRequest } from "../../src/coach/request";

/**
 * Sends the facts to the server and receives the coach's phrasing (SSE streaming or JSON).
 * The app only knows the server address and the access token, never the model key.
 */
export interface PhraseResult {
  text?: string;
  error?: string;
  /** Total round-trip time, in milliseconds. */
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
              // Skip malformed block
            }
          }
        }
      } finally {
        reader.releaseLock();
      }
      const text = (finalText ?? accumulated).trim();
      if (text) return { text, ms: Date.now() - started };
      return { error: streamError ?? "Empty response from server", ms: Date.now() - started };
    }

    let body: { text?: string; error?: string } = {};
    try {
      body = (await res.json()) as { text?: string; error?: string };
    } catch {
      // A proxy or firewall may return HTML (e.g. 502/504) instead of JSON.
    }
    if (!res.ok || !body.text) return { error: body.error ?? `Error ${res.status}`, ms: Date.now() - started };
    return { text: body.text, ms: Date.now() - started };
  } catch (e) {
    const timeout = e instanceof Error && e.name === "TimeoutError";
    return { error: timeout ? "Server too slow" : "Server unreachable", ms: Date.now() - started };
  }
}
