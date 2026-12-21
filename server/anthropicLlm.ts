import type { Llm, LlmInput } from "../src/coach/coach";

/** Stops at the timeout, or as soon as the rider is gone. */
const anySignal = (timeout: AbortSignal, gone?: AbortSignal) => (gone ? AbortSignal.any([timeout, gone]) : timeout);

/**
 * Calls Haiku (plain or SSE streaming). This file only lives on the server:
 * the API key is never in the app.
 */
export class AnthropicLlm implements Llm {
  constructor(
    private readonly apiKey: string,
    private readonly modelId: string,
    /** Bound on the wait for the first piece of text; the full answer has its own longer bound. */
    private readonly timeoutMs = 4000,
    private readonly totalTimeoutMs = 10_000,
  ) {}

  async complete({ system, user, signal }: LlmInput): Promise<string> {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: anySignal(AbortSignal.timeout(this.timeoutMs), signal),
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
    if (!res.ok) throw new Error(`Model error ${res.status}`);
    const data = (await res.json()) as { content?: { type: string; text?: string }[] };
    return data.content?.find((c) => c.type === "text")?.text ?? "";
  }

  async completeStream(
    { system, user, signal }: LlmInput,
    onDelta: (chunk: string) => void,
  ): Promise<string> {
    const totalTimeoutMs = Math.max(this.timeoutMs, this.totalTimeoutMs);
    const controller = new AbortController();
    const abortForTimeout = () => controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
    let firstTextTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(abortForTimeout, this.timeoutMs);
    const totalTimer = setTimeout(abortForTimeout, totalTimeoutMs);
    const onFirstText = () => {
      if (firstTextTimer !== undefined) {
        clearTimeout(firstTextTimer);
        firstTextTimer = undefined;
      }
    };

    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal: anySignal(controller.signal, signal),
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
      if (!res.ok || !res.body) throw new Error(`Model error ${res.status}`);

      const decoder = new TextDecoder();
      let buffer = "";
      let full = "";
      let stopped = false;

      const reader = res.body.getReader();
      try {
        while (true) {
          const { done, value: rawChunk } = await reader.read();
          if (done) break;
          buffer += decoder.decode(rawChunk, { stream: true }).replace(/\r\n/g, "\n");
          let splitAt = buffer.indexOf("\n\n");
          while (splitAt !== -1) {
            const block = buffer.slice(0, splitAt);
            buffer = buffer.slice(splitAt + 2);
            splitAt = buffer.indexOf("\n\n");

            const lines = block.split("\n");
            const eventName = lines.find((line) => line.startsWith("event:"))?.slice(6).trim();
            const dataLine = lines.find((line) => line.startsWith("data:"))?.slice(5).trim();
            let event:
              | {
                  type?: string;
                  delta?: { type?: string; text?: string };
                  error?: { message?: string } | string;
                }
              | undefined;
            if (dataLine && dataLine !== "[DONE]") {
              try {
                event = JSON.parse(dataLine);
              } catch {
                // Skip non-JSON SSE blocks.
              }
            }
            if (eventName === "error" || event?.type === "error") {
              const detail = typeof event?.error === "string" ? event.error : event?.error?.message;
              throw new Error(detail ?? "Model stream error");
            }
            if (!event) continue;
            if (event.type === "content_block_delta" && event.delta?.type === "text_delta" && event.delta.text) {
              full += event.delta.text;
              if (full.trim()) onFirstText();
              onDelta(event.delta.text);
            } else if (event.type === "message_stop") {
              stopped = true;
            }
          }
        }
      } finally {
        reader.releaseLock();
      }
      if (!stopped) throw new Error("Model stream ended early");
      return full.trim();
    } finally {
      clearTimeout(firstTextTimer);
      clearTimeout(totalTimer);
    }
  }
}
