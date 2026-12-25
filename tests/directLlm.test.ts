import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listModels, phraseDirect, visibleAnswer } from "../app/main/directLlm";
import type { CoachRequest } from "../src/coach/request";
import { AI_MODES, DEFAULT_SETTINGS, normalizeSettings, SAVED_KEY_MASK, withMaskedKeys, withoutKeyMasks, type Settings } from "../app/shared/settings";

const request: CoachRequest = { kind: "status", facts: { balancePercent: 82, cp: 230, profileLikelyLow: false }, language: "fr" };

interface Seen {
  url: string;
  headers: http.IncomingHttpHeaders;
  body: Record<string, unknown>;
}

const servers: http.Server[] = [];
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
});

/** Fake provider: records each request and answers with `reply`. */
async function fakeProvider(reply: (seen: Seen, res: http.ServerResponse) => void): Promise<{ url: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => (raw += chunk.toString()));
    req.on("end", () => {
      const entry = { url: req.url ?? "", headers: req.headers, body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {} };
      seen.push(entry);
      reply(entry, res);
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, seen };
}

const sse = (res: http.ServerResponse, events: unknown[]) => {
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const e of events) res.write(`data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`);
  res.end();
};

const settings = (patch: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, ...patch });

describe("own AI: Claude with the rider's key", () => {
  it("streams the answer with the server's prompt and sends the key only to Anthropic", async () => {
    const provider = await fakeProvider((_seen, res) =>
      sse(res, [
        { type: "message_start" },
        { type: "content_block_delta", delta: { type: "text_delta", text: "Réserve pleine, " } },
        { type: "content_block_delta", delta: { type: "text_delta", text: "tu peux y aller." } },
        { type: "message_stop" },
      ]),
    );
    const partials: string[] = [];
    const result = await phraseDirect(
      request,
      "anthropic",
      settings({ aiMode: "anthropic", anthropicKey: "sk-ant-test", anthropicModel: "claude-haiku-4-5" }),
      (text) => partials.push(text),
      provider.url,
    );
    expect(result.text).toBe("Réserve pleine, tu peux y aller.");
    expect(partials).toEqual(["Réserve pleine, ", "Réserve pleine, tu peux y aller."]);
    const call = provider.seen[0]!;
    expect(call.url).toBe("/v1/messages");
    expect(call.headers["x-api-key"]).toBe("sk-ant-test");
    expect(call.headers["anthropic-version"]).toBe("2023-06-01");
    expect(call.body.model).toBe("claude-haiku-4-5");
    expect(call.body.stream).toBe(true);
    expect(String(call.body.system)).toContain("directeur sportif");
    expect(JSON.stringify(call.body.messages)).toContain("82");
  });

  it("explains a rejected key and does not call anyone without a key", async () => {
    const provider = await fakeProvider((_seen, res) => {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }));
    });
    const s = settings({ aiMode: "anthropic", anthropicKey: "sk-ant-wrong" });
    expect((await phraseDirect(request, "anthropic", s, undefined, provider.url)).error).toBe("API key rejected");
    expect((await phraseDirect(request, "anthropic", settings({ anthropicKey: "" }), undefined, provider.url)).error).toBe("No API key");
    expect(provider.seen).toHaveLength(1);
  });
});

describe("own AI: OpenAI-compatible API and local model", () => {
  it("speaks the OpenAI chat format with a bearer key", async () => {
    const provider = await fakeProvider((_seen, res) =>
      sse(res, [{ choices: [{ delta: { role: "assistant" } }] }, { choices: [{ delta: { content: "Go now." } }] }, "[DONE]"]),
    );
    const result = await phraseDirect(request, "openai", settings({ openaiBaseUrl: provider.url, openaiKey: "sk-test", openaiModel: "some-model" }));
    expect(result.text).toBe("Go now.");
    const call = provider.seen[0]!;
    expect(call.url).toBe("/v1/chat/completions");
    expect(call.headers.authorization).toBe("Bearer sk-test");
    expect(call.body.model).toBe("some-model");
    expect((call.body.messages as { role: string }[]).map((m) => m.role)).toEqual(["system", "user"]);
  });

  it("talks to a local model without any key and hides its reasoning", async () => {
    const provider = await fakeProvider((_seen, res) =>
      sse(res, [
        { choices: [{ delta: { content: "<think>The rider has 82%" } }] },
        { choices: [{ delta: { content: " left…</think>" } }] },
        { choices: [{ delta: { content: "Tu as de la marge." } }] },
        "[DONE]",
      ]),
    );
    const partials: string[] = [];
    const result = await phraseDirect(request, "local", settings({ localBaseUrl: provider.url, localModel: "qwen3:4b" }), (t) => partials.push(t));
    expect(result.text).toBe("Tu as de la marge.");
    expect(partials).toEqual(["Tu as de la marge."]);
    expect(provider.seen[0]?.headers.authorization).toBeUndefined();
  });

  it("asks a local model to answer without thinking first, and a cloud model nothing of the kind", async () => {
    const provider = await fakeProvider((_seen, res) => sse(res, [{ choices: [{ delta: { content: "Ça va." } }] }, "[DONE]"]));
    await phraseDirect(request, "local", settings({ localBaseUrl: provider.url, localModel: "gemma4:e2b" }));
    await phraseDirect(request, "openai", settings({ openaiBaseUrl: provider.url, openaiKey: "sk-test", openaiModel: "gpt-test" }));
    expect(provider.seen.map((s) => s.body.reasoning_effort)).toEqual(["none", undefined]);
  });

  it("asks again without that setting when the local server refuses it", async () => {
    const provider = await fakeProvider((seen, res) => {
      if (seen.body.reasoning_effort) res.writeHead(400).end('{"error":{"message":"invalid think value"}}');
      else sse(res, [{ choices: [{ delta: { content: "Ça va." } }] }, "[DONE]"]);
    });
    const result = await phraseDirect(request, "local", settings({ localBaseUrl: provider.url, localModel: "qwen3:4b" }));
    expect(result.text).toBe("Ça va.");
    expect(provider.seen).toHaveLength(2);
  });

  it("asks only twice when the local server refuses the question itself", async () => {
    const provider = await fakeProvider((_seen, res) => res.writeHead(400).end("{}"));
    const result = await phraseDirect(request, "local", settings({ localBaseUrl: provider.url, localModel: "qwen3:4b" }));
    expect(result.error).toBe("Model error 400");
    expect(provider.seen).toHaveLength(2);
  });

  it("says when no local server answers, or when no model is chosen", async () => {
    const closed = settings({ localBaseUrl: "http://127.0.0.1:9/v1", localModel: "llama3.2" });
    expect((await phraseDirect(request, "local", closed)).error).toBe("Local model unreachable");
    expect((await phraseDirect(request, "local", settings({ localModel: "" }))).error).toBe("No model chosen");
  });

  it("lists the models the server offers", async () => {
    const provider = await fakeProvider((_seen, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ object: "list", data: [{ id: "llama3.2:3b" }, { id: "qwen3:4b" }, { id: "llama3.2:3b" }] }));
    });
    expect(await listModels("local", settings({ localBaseUrl: provider.url }))).toEqual({ models: ["llama3.2:3b", "qwen3:4b"] });
    expect(provider.seen[0]?.url).toBe("/v1/models");
  });

  it("keeps only the answer of a reasoning model", () => {
    expect(visibleAnswer("<think>a</think>Yes.")).toBe("Yes.");
    expect(visibleAnswer("Yes. <think>still thinking")).toBe("Yes. ");
    expect(visibleAnswer("<think>only thinking")).toBe("");
    // LM Studio and llama.cpp put <think> in the prompt: the stream only carries the closing tag.
    expect(visibleAnswer("Okay, the user asks whether to attack.</think>\n\nYes, go.")).toBe("Yes, go.");
    expect(visibleAnswer("Thinking.</think>Yes. <think>again")).toBe("Yes. ");
  });
});

describe("own AI: limits on what comes back", () => {
  const local = (url: string) => settings({ localBaseUrl: url, localModel: "some-model" });
  const piece = (content: string) => ({ choices: [{ delta: { content } }] });

  it("gives up on an answer far longer than asked", async () => {
    const provider = await fakeProvider((_seen, res) => sse(res, [...Array.from({ length: 100 }, () => piece("Keep breathing, stay calm and seated. ")), "[DONE]"]));
    const partials: string[] = [];
    const res = await phraseDirect(request, "local", local(provider.url), (partial) => partials.push(partial));
    expect(res.text).toBeUndefined();
    expect(res.error).toBe("Answer too long");
    expect(partials.length).toBeGreaterThan(0);
    expect(Math.max(...partials.map((p) => p.length))).toBeLessThanOrEqual(2000);
  });

  it("lets a reasoning model think longer than it answers, but not without end", async () => {
    const thinking = (pieces: number) => ["<think>", ...Array.from({ length: pieces }, () => "The rider asks for a status. ".repeat(10)), "</think>Hold on."].map(piece);
    const provider = await fakeProvider((_seen, res) => sse(res, [...thinking(100), "[DONE]"]));
    expect((await phraseDirect(request, "local", local(provider.url))).text).toBe("Hold on.");
    const endless = await fakeProvider((_seen, res) => sse(res, [...thinking(1000), "[DONE]"]));
    expect((await phraseDirect(request, "local", local(endless.url))).error).toBe("Answer too long");
  });

  it("stops reading a body that never ends", async () => {
    const closed = new Promise<void>((resolve) => {
      void fakeProvider((_seen, res) => {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.on("close", resolve);
        const write = (): void => {
          while (!res.destroyed && res.write("data: ".padEnd(256 * 1024, "x")));
          if (!res.destroyed) res.once("drain", write);
        };
        write();
      }).then(async (provider) => {
        expect((await phraseDirect(request, "local", local(provider.url))).error).toBe("Answer too long");
      });
    });
    await closed;
  });

  it("never sends the Anthropic key to the host of a redirect", async () => {
    const other = await fakeProvider((_seen, res) => res.end("{}"));
    const provider = await fakeProvider((_seen, res) => res.writeHead(307, { location: `${other.url}/messages` }).end());
    const mine = settings({ anthropicKey: "sk-ant-secret" });
    expect((await phraseDirect(request, "anthropic", mine, undefined, provider.url)).text).toBeUndefined();
    expect((await listModels("anthropic", mine, provider.url)).models).toEqual([]);
    expect(provider.seen).toHaveLength(2);
    expect(other.seen).toHaveLength(0);
  });
});

describe("own AI settings", () => {
  it("validates the mode, addresses and keys", () => {
    const s = normalizeSettings({
      aiMode: "anthropic",
      anthropicKey: " sk-ant-abc \n",
      openaiBaseUrl: "https://api.mistral.ai/v1/",
      localBaseUrl: "not a url",
      anthropicModel: "",
    });
    expect(s.aiMode).toBe("anthropic");
    expect(s.anthropicKey).toBe("sk-ant-abc");
    expect(s.anthropicModel).toBe(DEFAULT_SETTINGS.anthropicModel);
    expect(s.openaiBaseUrl).toBe("https://api.mistral.ai/v1");
    expect(s.localBaseUrl).toBe("");
    expect(normalizeSettings({ aiMode: "gemini" }).aiMode).toBe("none");
  });

  it("starts without an AI, and keeps the choice of a rider who had one", () => {
    expect(normalizeSettings({}).aiMode).toBe("none");
    for (const aiMode of AI_MODES) expect(normalizeSettings({ aiMode }).aiMode).toBe(aiMode);
  });

  it("never sends a saved key back to the interface, and keeps it when the mask comes back", () => {
    const saved = settings({ anthropicKey: "sk-ant-secret", openaiKey: "" });
    const shown = withMaskedKeys(saved);
    expect(shown.anthropicKey).toBe(SAVED_KEY_MASK);
    expect(shown.openaiKey).toBe("");
    expect(JSON.stringify(shown)).not.toContain("sk-ant-secret");
    expect(withoutKeyMasks({ anthropicKey: SAVED_KEY_MASK, openaiKey: "sk-new" })).toEqual({ openaiKey: "sk-new" });
  });
});

describe("own AI: incomplete and failing streams", () => {
  it("fails an Anthropic stream that emits an error event after partial text", async () => {
    const provider = await fakeProvider((_seen, res) =>
      sse(res, [
        { type: "content_block_delta", delta: { type: "text_delta", text: "Réserve pleine, " } },
        { type: "error", error: { type: "overloaded_error", message: "Overloaded" } },
      ]),
    );
    const res = await phraseDirect(
      request,
      "anthropic",
      settings({ aiMode: "anthropic", anthropicKey: "sk-ant-test", anthropicModel: "claude-haiku-4-5" }),
      () => undefined,
      provider.url,
    );
    expect(res.text).toBeUndefined();
    expect(res.error).toBe("Overloaded");
  });

  it.each(["max_tokens", "refusal"])("fails an Anthropic answer stopped by %s", async (reason) => {
    const provider = await fakeProvider((_seen, res) =>
      sse(res, [
        { type: "content_block_delta", delta: { type: "text_delta", text: "Réserve pleine, " } },
        { type: "message_delta", delta: { stop_reason: reason } },
        { type: "message_stop" },
      ]),
    );
    const res = await phraseDirect(
      request,
      "anthropic",
      settings({ aiMode: "anthropic", anthropicKey: "sk-ant-test", anthropicModel: "claude-haiku-4-5" }),
      () => undefined,
      provider.url,
    );
    expect(res.text).toBeUndefined();
    expect(res.error).toBe("Incomplete response from the model");
  });

  it("fails an Anthropic stream that ends without message_stop after partial text", async () => {
    const provider = await fakeProvider((_seen, res) =>
      sse(res, [{ type: "content_block_delta", delta: { type: "text_delta", text: "Réserve pleine, " } }]),
    );
    const res = await phraseDirect(
      request,
      "anthropic",
      settings({ aiMode: "anthropic", anthropicKey: "sk-ant-test", anthropicModel: "claude-haiku-4-5" }),
      () => undefined,
      provider.url,
    );
    expect(res.text).toBeUndefined();
    expect(res.error).toBeTruthy();
  });

  it("fails an OpenAI stream that emits an error after partial text", async () => {
    const provider = await fakeProvider((_seen, res) =>
      sse(res, [{ choices: [{ delta: { content: "Go " } }] }, { error: { message: "Upstream dropped" } }]),
    );
    const res = await phraseDirect(
      request,
      "openai",
      settings({ openaiBaseUrl: provider.url, openaiKey: "sk-test", openaiModel: "some-model" }),
    );
    expect(res.text).toBeUndefined();
    expect(res.error).toBe("Upstream dropped");
  });

  it("fails an OpenAI stream that ends without [DONE] or finish_reason after partial text", async () => {
    const provider = await fakeProvider((_seen, res) => sse(res, [{ choices: [{ delta: { content: "Go " } }] }]));
    const res = await phraseDirect(
      request,
      "openai",
      settings({ openaiBaseUrl: provider.url, openaiKey: "sk-test", openaiModel: "some-model" }),
    );
    expect(res.text).toBeUndefined();
    expect(res.error).toBeTruthy();
  });

  it("accepts an OpenAI stream that ends with finish_reason stop even without [DONE]", async () => {
    const provider = await fakeProvider((_seen, res) =>
      sse(res, [{ choices: [{ delta: { content: "Go now." }, finish_reason: "stop" }] }]),
    );
    const res = await phraseDirect(
      request,
      "openai",
      settings({ openaiBaseUrl: provider.url, openaiKey: "sk-test", openaiModel: "some-model" }),
    );
    expect(res.error).toBeUndefined();
    expect(res.text).toBe("Go now.");
  });

  it("lets a cloud stream finish after the first-text timeout once visible text arrives", async () => {
    vi.useFakeTimers();
    const encoder = new TextEncoder();
    vi.stubGlobal("fetch", async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          setTimeout(
            () => controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "Go " } }] })}\n\n`)),
            4000,
          );
          setTimeout(() => {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "now." } }] })}\n\n`));
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            controller.close();
          }, 9000);
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    });

    const pending = phraseDirect(
      request,
      "openai",
      settings({ openaiBaseUrl: "http://example.invalid/v1", openaiKey: "sk-test", openaiModel: "some-model" }),
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(9500);
    const res = await pending;
    expect(res.error).toBeUndefined();
    expect(res.text).toBe("Go now.");
  });

  it("times out a cloud stream that emits no visible text within the first-text timeout", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")));
      });
    });

    const pending = phraseDirect(
      request,
      "openai",
      settings({ openaiBaseUrl: "http://example.invalid/v1", openaiKey: "sk-test", openaiModel: "some-model" }),
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(6100);
    const res = await pending;
    expect(res.text).toBeUndefined();
    expect(res.error).toBe("Model too slow");
  });

  it("times out a started cloud stream that stalls past the total timeout", async () => {
    vi.useFakeTimers();
    const encoder = new TextEncoder();
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "Go " } }] })}\n\n`));
          init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason ?? new Error("aborted")));
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    });

    const pending = phraseDirect(
      request,
      "openai",
      settings({ openaiBaseUrl: "http://example.invalid/v1", openaiKey: "sk-test", openaiModel: "some-model" }),
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(15_100);
    const res = await pending;
    expect(res.text).toBeUndefined();
    expect(res.error).toBe("Model too slow");
  });
});
