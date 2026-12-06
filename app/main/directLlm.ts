import { buildMessage, systemPrompt } from "../../src/coach/prompt";
import type { CoachRequest } from "../../src/coach/request";
import type { AiMode, Settings } from "../shared/settings";
import type { PhraseResult } from "./coachClient";

/**
 * "Bring your own AI": the app phrases the answer itself, with the rider's own model,
 * instead of going through the Borduro server. The prompt is the very one the server uses;
 * only the validated facts leave the computer, and only towards the provider the rider chose
 * (or nowhere, with a local model).
 */

export type DirectMode = Exclude<AiMode, "server">;

interface Endpoint {
  protocol: "anthropic" | "openai";
  baseUrl: string;
  key: string;
  model: string;
  timeoutMs: number;
}

const ANTHROPIC_URL = "https://api.anthropic.com/v1";

/** A cloud model answers in a couple of seconds; a local one can be slower, and loads on its first question. */
const TIMEOUT_MS: Record<DirectMode, number> = { anthropic: 6000, openai: 6000, local: 20000 };

/** `anthropicUrl` only changes in tests, which answer from a local fake server. */
export function endpointFor(mode: DirectMode, s: Settings, anthropicUrl = ANTHROPIC_URL): Endpoint {
  if (mode === "anthropic") {
    return { protocol: "anthropic", baseUrl: anthropicUrl, key: s.anthropicKey, model: s.anthropicModel, timeoutMs: TIMEOUT_MS.anthropic };
  }
  if (mode === "openai") {
    return { protocol: "openai", baseUrl: s.openaiBaseUrl, key: s.openaiKey, model: s.openaiModel, timeoutMs: TIMEOUT_MS.openai };
  }
  return { protocol: "openai", baseUrl: s.localBaseUrl, key: "", model: s.localModel, timeoutMs: TIMEOUT_MS.local };
}

/** Error raised with a message that can be shown as is. */
class AiError extends Error {}

function headersFor(e: Endpoint): Record<string, string> {
  if (e.protocol === "anthropic") {
    return { "content-type": "application/json", "x-api-key": e.key, "anthropic-version": "2023-06-01" };
  }
  return { "content-type": "application/json", ...(e.key && { authorization: `Bearer ${e.key}` }) };
}

function statusError(status: number): AiError {
  if (status === 401 || status === 403) return new AiError("API key rejected");
  if (status === 404) return new AiError("Model or address not found");
  if (status === 429) return new AiError("Rate limit or quota reached");
  return new AiError(`Model error ${status}`);
}

/**
 * Reasoning models (DeepSeek R1, Qwen 3…) write their thinking between <think> tags before the answer:
 * the rider only hears the answer. An unclosed tag hides everything after it, until it closes.
 * LM Studio and llama.cpp put the opening tag in the prompt, so the stream only carries the closing one:
 * everything up to a lone </think> is thinking too.
 */
export function visibleAnswer(raw: string): string {
  let text = raw.replace(/<think>[\s\S]*?<\/think>/g, "");
  const orphanClose = text.lastIndexOf("</think>");
  if (orphanClose !== -1) text = text.slice(orphanClose + "</think>".length);
  const open = text.indexOf("<think>");
  return (open === -1 ? text : text.slice(0, open)).trimStart();
}

/** Reads a server-sent event stream and hands over the JSON of each `data:` line. */
async function readSse(body: ReadableStream<Uint8Array>, onData: (data: unknown) => void): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";
  const reader = body.getReader();
  const handle = (block: string) => {
    for (const line of block.split("\n")) {
      if (!line.startsWith("data:")) continue;
      const raw = line.slice(5).trim();
      if (!raw || raw === "[DONE]") continue;
      try {
        onData(JSON.parse(raw));
      } catch {
        // Skip a non-JSON line
      }
    }
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let splitAt = buffer.indexOf("\n\n");
      while (splitAt !== -1) {
        handle(buffer.slice(0, splitAt));
        buffer = buffer.slice(splitAt + 2);
        splitAt = buffer.indexOf("\n\n");
      }
    }
    handle(buffer);
  } finally {
    reader.releaseLock();
  }
}

/** One streamed completion; `onText` receives the visible answer so far. */
async function complete(e: Endpoint, system: string, user: string, onText: (text: string) => void): Promise<string> {
  const anthropic = e.protocol === "anthropic";
  const res = await fetch(`${e.baseUrl}/${anthropic ? "messages" : "chat/completions"}`, {
    method: "POST",
    signal: AbortSignal.timeout(e.timeoutMs),
    headers: headersFor(e),
    body: JSON.stringify(
      anthropic
        ? { model: e.model, max_tokens: 1024, stream: true, system, messages: [{ role: "user", content: user }] }
        : // No token limit here: OpenAI's newer models refuse `max_tokens`, and the prompt already asks for 35 words at most.
          { model: e.model, stream: true, messages: [{ role: "system", content: system }, { role: "user", content: user }] },
    ),
  });
  if (!res.ok || !res.body) throw statusError(res.status);

  let raw = "";
  let shown = "";
  let streamError: string | undefined;
  await readSse(res.body, (data) => {
    const event = data as {
      type?: string;
      delta?: { type?: string; text?: string };
      choices?: { delta?: { content?: string | null } }[];
      error?: { message?: string } | string;
    };
    if (event.error) streamError = typeof event.error === "string" ? event.error : (event.error.message ?? "Model error");
    const piece = anthropic
      ? event.type === "content_block_delta" && event.delta?.type === "text_delta"
        ? event.delta.text
        : undefined
      : event.choices?.[0]?.delta?.content;
    if (!piece) return;
    raw += piece;
    const visible = visibleAnswer(raw);
    if (visible !== shown) {
      shown = visible;
      if (visible.trim()) onText(visible);
    }
  });
  const text = visibleAnswer(raw).trim();
  if (!text && streamError) throw new AiError(streamError.slice(0, 200));
  return text;
}

function missingSetting(mode: DirectMode, e: Endpoint): string | undefined {
  if (mode !== "local" && !e.key) return "No API key";
  if (!e.model) return "No model chosen";
  return undefined;
}

function describeFailure(error: unknown, mode: DirectMode): string {
  if (error instanceof AiError) return error.message;
  if (error instanceof Error && error.name === "TimeoutError") return "Model too slow";
  return mode === "local" ? "Local model unreachable" : "Model unreachable";
}

/** Phrases the facts with the rider's own model; same contract as the Borduro server client. */
export async function phraseDirect(
  request: CoachRequest,
  mode: DirectMode,
  settings: Settings,
  onDelta?: (partialText: string) => void,
  anthropicUrl = ANTHROPIC_URL,
): Promise<PhraseResult> {
  const started = Date.now();
  const endpoint = endpointFor(mode, settings, anthropicUrl);
  const missing = missingSetting(mode, endpoint);
  if (missing) return { error: missing, ms: 0 };
  try {
    const text = await complete(endpoint, systemPrompt(request.language), buildMessage(request), (partial) => onDelta?.(partial));
    if (!text) return { error: "Empty response from the model", ms: Date.now() - started };
    return { text, ms: Date.now() - started };
  } catch (error) {
    return { error: describeFailure(error, mode), ms: Date.now() - started };
  }
}

/** Models offered by the provider (GET /models works with Anthropic, OpenAI-compatible APIs, Ollama and LM Studio). */
export async function listModels(
  mode: DirectMode,
  settings: Settings,
  anthropicUrl = ANTHROPIC_URL,
): Promise<{ models: string[]; error?: string }> {
  const endpoint = endpointFor(mode, settings, anthropicUrl);
  if (mode !== "local" && !endpoint.key) return { models: [], error: "No API key" };
  try {
    const headers = headersFor(endpoint);
    delete headers["content-type"];
    const res = await fetch(`${endpoint.baseUrl}/models${endpoint.protocol === "anthropic" ? "?limit=100" : ""}`, {
      headers,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw statusError(res.status);
    const body = (await res.json()) as { data?: { id?: unknown }[] };
    const models = (body.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === "string" && id.length > 0);
    return { models: [...new Set(models)].slice(0, 200) };
  } catch (error) {
    return { models: [], error: describeFailure(error, mode) };
  }
}
