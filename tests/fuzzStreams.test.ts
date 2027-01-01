import { afterEach, describe, expect, it, vi } from "vitest";
import { phrase } from "../app/main/coachClient";
import { phraseDebrief, phraseLive } from "../app/main/directLlm";
import { normalizeSettings } from "../app/shared/settings";
import { AnthropicLlm } from "../server/anthropicLlm";
import { buildPrompt } from "../src/coach/prompt";
import type { CoachRequest } from "../src/coach/request";
import { forSeeds, type Random } from "./fixtures/random";

afterEach(() => vi.unstubAllGlobals());

const REQUEST: CoachRequest = { kind: "status", facts: { balancePercent: 82, cp: 230, profileLikelyLow: false } };
const SETTINGS = normalizeSettings({ anthropicKey: "k", grokKey: "k", openaiKey: "k", openaiModel: "m", localModel: "m" });

const WORDS = ["Yes, ", "go", " 250 W", "é", "’", "🚴", "Réserve ", "\n", "\\n\\n", "\u2028", "data: x", "event: error", "\"", ".", "  "];
const answer = (random: Random) => ["Go ", ...random.list(10, () => random.pick(WORDS)), "now."];

/** The bytes of an answer as the network may cut them: anywhere, even inside a character or a line end. */
function chunks(random: Random, text: string): Uint8Array[] {
  const bytes = new TextEncoder().encode(text);
  const longest = random.pick([1, 3, 20, 400]);
  const out: Uint8Array[] = [];
  for (let at = 0; at < bytes.length; at += out.at(-1)!.length) out.push(bytes.slice(at, at + random.int(1, longest)));
  return out;
}

function answerWith(pieces: Uint8Array[], cut = false): void {
  const next = pieces.values();
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const { value, done } = next.next();
      if (!done) controller.enqueue(value);
      else if (cut) controller.error(new TypeError("terminated"));
      else controller.close();
    },
  });
  vi.stubGlobal("fetch", async () => new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
}

/** One event, now and then after a comment that keeps the connection open. */
const event = (random: Random, nl: string, data: object, name?: string) =>
  (random.chance(0.15) ? `: keep-alive${nl}${nl}` : "") + (name ? `event: ${name}${nl}` : "") + `data:${random.pick([" ", ""])}${JSON.stringify(data)}${nl}${nl}`;

const anthropicPiece = (random: Random, nl: string, text: string) =>
  event(random, nl, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, "content_block_delta");

function anthropicEnd(random: Random, nl: string, end: string): string {
  if (end === "error") return event(random, nl, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, "error");
  const reason = end === "too long" ? "max_tokens" : "end_turn";
  if (end !== "whole" && end !== "too long") return "";
  return event(random, nl, { type: "message_delta", delta: { stop_reason: reason } }, "message_delta") + event(random, nl, { type: "message_stop" }, "message_stop");
}

const chat = (random: Random, nl: string, delta: object, finish_reason: string | null = null) =>
  event(random, nl, { id: "1", choices: [{ index: 0, delta, finish_reason }] });

function chatEnd(random: Random, nl: string, end: string): string {
  if (end === "error") return event(random, nl, { error: { message: "Overloaded", code: 503 } });
  if (end === "too long") return chat(random, nl, {}, "length") + `data: [DONE]${nl}${nl}`;
  if (end !== "whole") return "";
  // The last line often comes without the blank line that should follow it.
  return random.pick([chat(random, nl, {}, "stop"), chat(random, nl, {}, "stop") + event(random, nl, { choices: [], usage: {} }) + `data: [DONE]${nl}${nl}`, "data: [DONE]"]);
}

/** "cut": the connection breaks. "missing": it closes cleanly before the end. */
const ENDS = ["whole", "whole", "error", "too long", "cut", "missing"] as const;

describe("streamed answers, however the network cuts them", () => {
  it("come whole from the coach server, or not at all", async () => {
    await forSeeds(500, async (random) => {
      const pieces = answer(random);
      const end = random.pick(["whole", "error", "cut", "missing"] as const);
      // Borduro's own server: it ends its lines with \n only.
      const body = pieces.map((delta) => event(random, "\n", { delta }, "delta")).join("") +
        (end === "whole" ? event(random, "\n", { text: pieces.join(""), modelMs: 3 }, "done") : "") +
        (end === "error" ? event(random, "\n", { error: "The model did not respond." }, "error") : "");
      answerWith(chunks(random, body), end === "cut");
      const partials: string[] = [];
      const result = await phrase(REQUEST, { serverUrl: "http://coach", token: "t" }, (text) => partials.push(text));
      expect(partials).toEqual(pieces.map((_, i) => pieces.slice(0, i + 1).join("")));
      if (end === "whole") expect(result.text).toBe(pieces.join(""));
      else expect(result).toEqual({ error: expect.any(String), ms: expect.any(Number) });
    });
  });

  it("come whole from Anthropic to the server, or not at all", async () => {
    await forSeeds(500, async (random) => {
      const pieces = answer(random);
      const end = random.pick(ENDS);
      const nl = random.pick(["\n", "\r\n"]);
      answerWith(chunks(random, pieces.map((text) => anthropicPiece(random, nl, text)).join("") + anthropicEnd(random, nl, end)), end === "cut");
      let streamed = "";
      const result = new AnthropicLlm("k", "m").completeStream({ system: "", user: "" }, (piece) => (streamed += piece));
      if (end === "whole") expect(await result).toBe(pieces.join(""));
      else await expect(result).rejects.toThrow();
      expect(streamed).toBe(pieces.join(""));
    });
  });

  it("come whole from the rider's own model, without its thinking, or not at all", async () => {
    await forSeeds(700, async (random) => {
      const mode = random.pick(["anthropic", "grok", "openai", "local"] as const);
      const pieces = answer(random);
      const end = random.pick(ENDS);
      const nl = random.pick(["\n", "\r\n"]);
      const thinking = random.pick([
        chat(random, nl, { role: "assistant", content: "" }),
        chat(random, nl, { content: "<think>" }) + chat(random, nl, { content: "Hm, 300 W." }) + chat(random, nl, { content: "</think>\n\n" }),
        chat(random, nl, { content: null, reasoning_content: "Hm, 300 W." }),
        chat(random, nl, { content: [{ type: "thinking", thinking: [{ type: "text", text: "Hm, 300 W." }] }] }),
      ]);
      const body = mode === "anthropic"
        ? pieces.map((text) => anthropicPiece(random, nl, text)).join("") + anthropicEnd(random, nl, end)
        : thinking + pieces.map((content) => chat(random, nl, { content })).join("") + chatEnd(random, nl, end);
      answerWith(chunks(random, body), end === "cut");
      const partials: string[] = [];
      const result = await phraseDebrief(buildPrompt(REQUEST), mode, SETTINGS, (text) => partials.push(text));
      for (const partial of partials) expect(pieces.join("").startsWith(partial), partial).toBe(true);
      if (end === "whole") expect(result.text).toBe(pieces.join(""));
      else expect(result).toEqual({ error: expect.any(String), ms: expect.any(Number) });
    });
  });
});

describe("what a provider may send", () => {
  const bytes = (...parts: string[]) => parts.map((part) => new TextEncoder().encode(part));
  const chunk = (delta: object, finish_reason: string | null = null) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`;

  it("a list of parts, thinking then text (Mistral's reasoning models)", async () => {
    answerWith(bytes(
      chunk({ content: [{ type: "thinking", thinking: [{ type: "text", text: "The reserve is at 82 %." }] }] }),
      chunk({ content: [{ type: "thinking", thinking: [] }, { type: "text", text: "Yes, " }] }),
      chunk({ content: "go." }, "stop"),
    ));
    expect((await phraseLive(REQUEST, "openai", SETTINGS)).text).toBe("Yes, go.");
  });

  it("an answer cut at the token limit, or stopped by its filter: the computed answer is used", async () => {
    for (const reason of ["length", "content_filter"]) {
      answerWith(bytes(chunk({ content: "Yes, you can hold" }), chunk({}, reason), "data: [DONE]\n\n"));
      expect(await phraseLive(REQUEST, "local", SETTINGS), reason).toMatchObject({ error: "Incomplete response from the model" });
    }
  });

  it("a line end cut in two by the network", async () => {
    const piece = (text: string) => `data: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text } })}\r\n\r`;
    answerWith(bytes(piece("Stay "), `\n${piece("at 230 W.")}`, '\ndata: {"type":"message_stop"}\r\n\r\n'));
    expect(await new AnthropicLlm("k", "m").completeStream({ system: "", user: "" }, () => undefined)).toBe("Stay at 230 W.");
  });
});
