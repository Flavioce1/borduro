import { buildPrompt } from "../../src/coach/prompt";
import type { CoachRequest } from "../../src/coach/request";
import { boundsFor, type Bounds, type CoachUse } from "../shared/coachBounds";
import { SAVED_KEY_MASK, type AiMode, type LiveAiMode, type Settings } from "../shared/settings";
import { AnswerTooLong, limitBytes, limitedJson, MAX_ANSWER_CHARS } from "./answerLimits";
import type { PhraseResult } from "./coachClient";

/**
 * "Bring your own AI": the app phrases the answer itself, with the rider's own model,
 * instead of going through the Borduro server. The prompt is the very one the server uses;
 * only the validated facts leave the computer, and only towards the provider the rider chose
 * (or nowhere, with a local model).
 */

/** What a model receives: its instructions, and the facts. */
export interface Prompt {
  system: string;
  user: string;
}

export type DirectMode = Exclude<AiMode, "none" | "server">;

interface Endpoint {
  protocol: "anthropic" | "openai";
  baseUrl: string;
  key: string;
  model: string;
  /** Ask the model to answer at once instead of thinking first. */
  noThinking?: boolean;
  /** The address is a constant: neither the key nor the facts follow a redirect elsewhere. */
  fixedAddress?: boolean;
}

const ANTHROPIC_URL = "https://api.anthropic.com/v1";
const GROK_URL = "https://api.x.ai/v1";

/** `testUrl` replaces the constant address of Claude or Grok in tests, which answer from a local fake server. */
export function endpointFor(mode: DirectMode, s: Settings, testUrl?: string): Endpoint {
  if (mode === "anthropic") {
    return { protocol: "anthropic", baseUrl: testUrl ?? ANTHROPIC_URL, key: s.anthropicKey, model: s.anthropicModel, fixedAddress: true };
  }
  if (mode === "grok") {
    return { protocol: "openai", baseUrl: testUrl ?? GROK_URL, key: s.grokKey, model: s.grokModel, fixedAddress: true };
  }
  if (mode === "openai") {
    return { protocol: "openai", baseUrl: s.openaiBaseUrl, key: s.openaiKey, model: s.openaiModel };
  }
  return { protocol: "openai", baseUrl: s.localBaseUrl, key: "", model: s.localModel, noThinking: true };
}

/** What a model may send in all: its thinking first, for some, and the envelope of each streamed piece. */
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
/** The answer and the thinking written with it, between <think> tags. */
const MAX_WRITTEN_CHARS = 64_000;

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
  let answer = "";
  let from = 0;
  // One pass, tag after tag: this runs again on every streamed piece.
  for (;;) {
    const open = raw.indexOf("<think>", from);
    const close = raw.indexOf("</think>", from);
    if (close !== -1 && (open === -1 || close < open)) answer = "";
    else answer += raw.slice(from, open === -1 ? undefined : open);
    if (close === -1) return answer.trimStart();
    from = close + "</think>".length;
  }
}

/** The text of a streamed piece. Mistral's reasoning models send a list of parts: their thinking, then the answer. */
function answerText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part: { type?: string; text?: string } | null) => (part?.type === "text" ? (part.text ?? "") : "")).join("");
}

/** Reads a server-sent event stream and hands over each event's JSON (and name) or `[DONE]`. */
async function readSse(
  body: ReadableStream<Uint8Array>,
  onEvent: (data: unknown, eventName?: string) => void,
  onDone: () => void,
): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";
  const reader = limitBytes(body, MAX_RESPONSE_BYTES).getReader();
  const handle = (block: string) => {
    const lines = block.split("\n");
    const eventName = lines.find((line) => line.startsWith("event:"))?.slice(6).trim();
    const dataLines = lines.filter((line) => line.startsWith("data:"));
    if (dataLines.length === 0) {
      if (eventName === "error") onEvent({ type: "error" }, eventName);
      return;
    }
    for (const line of dataLines) {
      const raw = line.slice(5).trim();
      if (!raw) continue;
      if (raw === "[DONE]") {
        onDone();
        continue;
      }
      let data: unknown;
      try {
        data = JSON.parse(raw);
      } catch {
        // Not JSON: only the name of the event counts.
      }
      if (data || eventName === "error") onEvent(data ?? { type: "error" }, eventName);
    }
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      // On the whole buffer: a chunk may end between the two characters of a line end.
      buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, "\n");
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

/**
 * Ollama and llama.cpp make every model that can think do so unless told otherwise, and stream the thinking apart from
 * the answer: the rider would hear nothing until the timeout. Servers without this field ignore it, except a few
 * versions that refuse its value (Ollama 0.11.5 to 0.12.3): the question is then asked again without it.
 */
const NO_THINKING = { reasoning_effort: "none" };

/** One streamed completion; `onText` receives the visible answer so far. `extraBody` never replaces a field set here. */
async function complete(
  e: Endpoint,
  bounds: Bounds,
  system: string,
  user: string,
  onText: (text: string) => void,
  extraBody?: Record<string, unknown>,
): Promise<string> {
  const anthropic = e.protocol === "anthropic";
  const controller = new AbortController();
  let timedOut = false;
  const abortForTimeout = () => {
    timedOut = true;
    controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
  };
  let firstTextTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(abortForTimeout, bounds.firstText);
  const totalTimer = setTimeout(abortForTimeout, bounds.total);
  const onFirstText = () => {
    if (firstTextTimer !== undefined) {
      clearTimeout(firstTextTimer);
      firstTextTimer = undefined;
    }
  };

  try {
    const body = anthropic
      ? { model: e.model, max_tokens: 1024, stream: true, system, messages: [{ role: "user", content: user }] }
      : // No token limit here: OpenAI's newer models refuse `max_tokens`, and the prompt already asks for 35 words at most.
        { model: e.model, stream: true, messages: [{ role: "system", content: system }, { role: "user", content: user }] };
    const send = (extra = {}) =>
      fetch(`${e.baseUrl}/${anthropic ? "messages" : "chat/completions"}`, {
        method: "POST",
        signal: controller.signal,
        headers: headersFor(e),
        // Anthropic's key travels in a header of its own, which would follow a redirect to another host.
        ...(e.fixedAddress && { redirect: "error" as const }),
        body: JSON.stringify({ ...extraBody, ...body, ...extra }),
      });
    let res = await send(e.noThinking ? NO_THINKING : {});
    if (e.noThinking && res.status === 400) {
      await res.body?.cancel();
      res = await send();
    }
    if (!res.ok || !res.body) throw statusError(res.status);

    let raw = "";
    let shown = "";
    let finished = false;
    let streamError: string | undefined;
    await readSse(
      res.body,
      (data, eventName) => {
        const event = data as {
          type?: string;
          delta?: { type?: string; text?: string; stop_reason?: string | null };
          choices?: { delta?: { content?: unknown }; finish_reason?: string | null }[];
          error?: { message?: string } | string;
        };
        if (event.error || eventName === "error" || (anthropic && event.type === "error")) {
          streamError = typeof event.error === "string" ? event.error : (event.error?.message ?? "Model error");
          return;
        }
        // Cut at the token limit, or declined by the model's safety checks: the computed answer is used instead.
        if (anthropic && event.type === "message_delta" && ["max_tokens", "refusal"].includes(event.delta?.stop_reason ?? "")) {
          streamError = "Incomplete response from the model";
          return;
        }
        if (anthropic && event.type === "message_stop") {
          finished = true;
          return;
        }
        const finishReason = !anthropic ? event.choices?.[0]?.finish_reason : undefined;
        if (finishReason === "error") {
          streamError ??= "Model error";
        } else if (finishReason === "length" || finishReason === "content_filter") {
          streamError ??= "Incomplete response from the model";
        } else if (typeof finishReason === "string" && finishReason.length > 0) {
          finished = true;
        }
        const piece = anthropic
          ? event.type === "content_block_delta" && event.delta?.type === "text_delta"
            ? event.delta.text
            : undefined
          : answerText(event.choices?.[0]?.delta?.content);
        if (!piece) return;
        raw += piece;
        if (raw.length > MAX_WRITTEN_CHARS) throw new AnswerTooLong();
        const visible = visibleAnswer(raw);
        if (visible.length > MAX_ANSWER_CHARS) throw new AnswerTooLong();
        if (visible !== shown) {
          shown = visible;
          if (visible.trim()) {
            onFirstText();
            onText(visible);
          }
        }
      },
      () => {
        if (!anthropic) finished = true;
      },
    );
    // Shown to the rider as is: a provider may quote the key it was given.
    if (streamError) throw new AiError((e.key ? streamError.replaceAll(e.key, SAVED_KEY_MASK) : streamError).slice(0, 200));
    if (!finished) throw new AiError("Incomplete response from the model");
    return visibleAnswer(raw).trim();
  } catch (error) {
    if (timedOut) throw new DOMException("The operation timed out.", "TimeoutError");
    controller.abort(); // Nothing more is read: the model can stop writing.
    throw error;
  } finally {
    clearTimeout(firstTextTimer);
    clearTimeout(totalTimer);
  }
}

function missingSetting(mode: DirectMode, e: Endpoint): string | undefined {
  if (!e.baseUrl) return "No API address";
  if (mode !== "local" && !e.key) return "No API key";
  if (!e.model) return "No model chosen";
  return undefined;
}

function describeFailure(error: unknown, mode: DirectMode): string {
  if (error instanceof AiError || error instanceof AnswerTooLong) return error.message;
  if (error instanceof Error && error.name === "TimeoutError") return "Model too slow";
  return mode === "local" ? "Local model unreachable" : "Model unreachable";
}

/** Phrases the facts with the rider's own model; same contract as the Borduro server client. */
async function phraseDirect(
  use: CoachUse,
  request: CoachRequest | Prompt,
  mode: DirectMode,
  settings: Settings,
  onDelta?: (partialText: string) => void,
  testUrl?: string,
  extraBody?: Record<string, unknown>,
): Promise<PhraseResult> {
  const started = Date.now();
  const endpoint = endpointFor(mode, settings, testUrl);
  const missing = missingSetting(mode, endpoint);
  if (missing) return { error: missing, ms: 0 };
  try {
    const { system, user } = "system" in request ? request : buildPrompt(request);
    const text = await complete(endpoint, boundsFor(use, endpoint.baseUrl), system, user, (partial) => onDelta?.(partial), extraBody);
    if (!text) return { error: "Empty response from the model", ms: Date.now() - started };
    return { text, ms: Date.now() - started };
  } catch (error) {
    return { error: describeFailure(error, mode), ms: Date.now() - started };
  }
}

/** The answer to a question asked during a race: only the modes that answer during one are accepted. */
export function phraseLive(
  request: CoachRequest,
  mode: LiveAiMode,
  settings: Settings,
  onDelta?: (partialText: string) => void,
  testUrl?: string,
): Promise<PhraseResult> {
  return phraseDirect("live", request, mode, settings, onDelta, testUrl);
}

/**
 * An answer outside a race, where the rider can wait for a model that reasons first: the comment on a finished race,
 * with a prompt of its own (see debrief.ts), or the sample question of the settings.
 */
export function phraseDebrief(
  request: CoachRequest | Prompt,
  mode: DirectMode,
  settings: Settings,
  onDelta?: (partialText: string) => void,
  testUrl?: string,
): Promise<PhraseResult> {
  return phraseDirect("debrief", request, mode, settings, onDelta, testUrl);
}

/** `phraseLive` with fields added to the request, for scripts/coach-eval/run.ts only: the app never calls it. */
export function phraseForEval(
  request: CoachRequest,
  mode: LiveAiMode,
  settings: Settings,
  onDelta?: (partialText: string) => void,
  extraBody?: Record<string, unknown>,
): Promise<PhraseResult> {
  return phraseDirect("live", request, mode, settings, onDelta, undefined, extraBody);
}

/** Models offered by the provider (GET /models works with Anthropic, Grok, OpenAI-compatible APIs, Ollama and LM Studio). */
export async function listModels(
  mode: DirectMode,
  settings: Settings,
  testUrl?: string,
): Promise<{ models: string[]; error?: string }> {
  const endpoint = endpointFor(mode, settings, testUrl);
  if (!endpoint.baseUrl) return { models: [], error: "No API address" };
  if (mode !== "local" && !endpoint.key) return { models: [], error: "No API key" };
  try {
    const headers = headersFor(endpoint);
    delete headers["content-type"];
    const res = await fetch(`${endpoint.baseUrl}/models${endpoint.protocol === "anthropic" ? "?limit=100" : ""}`, {
      headers,
      signal: AbortSignal.timeout(5000),
      ...(endpoint.fixedAddress && { redirect: "error" as const }),
    });
    if (!res.ok) throw statusError(res.status);
    const body = (await limitedJson(res, MAX_RESPONSE_BYTES)) as { data?: { id?: unknown }[] };
    const models = (body.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === "string" && id.length > 0);
    return { models: [...new Set(models)].slice(0, 200) };
  } catch (error) {
    return { models: [], error: describeFailure(error, mode) };
  }
}
