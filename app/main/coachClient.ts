import type { CoachRequest } from "../../src/coach/request";
import { AnswerTooLong, limitBytes, limitedJson, MAX_ANSWER_CHARS } from "./answerLimits";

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

/** Wait for the first piece of text (slightly above the server's 4 s) and the whole answer (above the server's 10 s). */
const FIRST_TEXT_TIMEOUT_MS = 5000;
const TOTAL_TIMEOUT_MS = 12_000;
/** The answer, with the envelope of each streamed piece. */
const MAX_RESPONSE_BYTES = 1024 * 1024;

export async function phrase(
  request: CoachRequest,
  config: { serverUrl: string; token: string; timeoutMs?: number },
  onDelta?: (partialText: string) => void,
): Promise<PhraseResult> {
  const started = Date.now();
  const firstTextTimeoutMs = config.timeoutMs ?? FIRST_TEXT_TIMEOUT_MS;
  const totalTimeoutMs = TOTAL_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const abortForTimeout = () => {
    timedOut = true;
    controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
  };
  let firstTextTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(abortForTimeout, firstTextTimeoutMs);
  const totalTimer = setTimeout(abortForTimeout, totalTimeoutMs);
  const onFirstText = () => {
    if (firstTextTimer !== undefined) {
      clearTimeout(firstTextTimer);
      firstTextTimer = undefined;
    }
  };
  try {
    const res = await fetch(`${config.serverUrl}/v1/phrase`, {
      method: "POST",
      signal: controller.signal,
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
      let finished = false;
      let streamError: string | undefined;

      const reader = limitBytes(res.body, MAX_RESPONSE_BYTES).getReader();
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
            let payload: { delta?: string; text?: string; error?: string } | null;
            try {
              payload = JSON.parse(dataRaw) as typeof payload;
            } catch {
              continue; // Skip malformed block
            }
            if (eventName === "delta" && payload?.delta) {
              accumulated += payload.delta;
              if (accumulated.length > MAX_ANSWER_CHARS) throw new AnswerTooLong();
              if (accumulated.trim()) onFirstText();
              onDelta?.(accumulated);
            } else if (eventName === "done") {
              finished = true;
              if (typeof payload?.text === "string") finalText = payload.text;
            } else if (eventName === "error") {
              streamError = payload?.error || "The model did not respond.";
            }
          }
        }
      } finally {
        reader.releaseLock();
      }
      if (streamError) return { error: streamError, ms: Date.now() - started };
      if (!finished) return { error: "Incomplete response from server", ms: Date.now() - started };
      const text = (finalText ?? "").trim();
      if (text.length > MAX_ANSWER_CHARS) throw new AnswerTooLong();
      if (text) return { text, ms: Date.now() - started };
      return { error: "Empty response from server", ms: Date.now() - started };
    }

    let body: { text?: string; error?: string } = {};
    try {
      body = (await limitedJson(res, MAX_RESPONSE_BYTES)) as { text?: string; error?: string };
    } catch {
      // A proxy or firewall may return HTML (e.g. 502/504) instead of JSON.
    }
    if (!res.ok || !body.text) return { error: body.error ?? `Error ${res.status}`, ms: Date.now() - started };
    if (body.text.length > MAX_ANSWER_CHARS) throw new AnswerTooLong();
    return { text: body.text, ms: Date.now() - started };
  } catch (e) {
    if (e instanceof AnswerTooLong) {
      controller.abort(); // Nothing more is read: the server can stop too.
      return { error: e.message, ms: Date.now() - started };
    }
    const timeout = timedOut || (e instanceof Error && e.name === "TimeoutError");
    return { error: timeout ? "Server too slow" : "Server unreachable", ms: Date.now() - started };
  } finally {
    clearTimeout(firstTextTimer);
    clearTimeout(totalTimer);
  }
}
