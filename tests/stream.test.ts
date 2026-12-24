import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { phrase } from "../app/main/coachClient";
import { RaceEngine } from "../app/renderer/src/race/engine";
import { AnthropicLlm } from "../server/anthropicLlm";
import { createCoachServer } from "../server/app";
import type { Llm } from "../src/coach/coach";

const servers: http.Server[] = [];
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
});

async function startHttp(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function sseResponse(events: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const e of events) controller.enqueue(encoder.encode(e));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
}

describe("SSE streaming", () => {
  it("streams the reply to the client over SSE", async () => {
    const llm: Llm = {
      async complete() {
        return "Unused";
      },
      async completeStream(_input, onDelta) {
        onDelta("Yes, ");
        onDelta("go ");
        onDelta("hard.");
        return "Yes, go hard.";
      },
    };
    const server = createCoachServer({ llm, tokens: new Set(["stream-tok"]) });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const partials: string[] = [];
    const res = await phrase(
      { kind: "status", facts: { balancePercent: 82, cp: 230, profileLikelyLow: false } },
      { serverUrl: url, token: "stream-tok" },
      (partial) => partials.push(partial),
    );
    expect(res.text).toBe("Yes, go hard.");
    expect(partials).toEqual(["Yes, ", "Yes, go ", "Yes, go hard."]);
  });

  it("rejects a stream that ends without a done event after sending deltas", async () => {
    const url = await startHttp((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`event: delta\ndata: ${JSON.stringify({ delta: "Yes, go " })}\n\n`);
      res.end();
    });

    const partials: string[] = [];
    const res = await phrase(
      { kind: "status", facts: { balancePercent: 82, cp: 230, profileLikelyLow: false } },
      { serverUrl: url, token: "tok" },
      (partial) => partials.push(partial),
    );
    expect(partials).toEqual(["Yes, go "]);
    expect(res.text).toBeUndefined();
    expect(res.error).toBeTruthy();
  });

  it("rejects a stream that sends an error event after deltas", async () => {
    const url = await startHttp((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`event: delta\ndata: ${JSON.stringify({ delta: "Hold steady, " })}\n\n`);
      res.write(`event: error\ndata: ${JSON.stringify({ error: "The model did not respond." })}\n\n`);
      res.end();
    });

    const res = await phrase(
      { kind: "status", facts: { balancePercent: 82, cp: 230, profileLikelyLow: false } },
      { serverUrl: url, token: "tok" },
      () => undefined,
    );
    expect(res.text).toBeUndefined();
    expect(res.error).toBe("The model did not respond.");
  });

  it("rejects a stream that sends done with empty text", async () => {
    const url = await startHttp((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`event: delta\ndata: ${JSON.stringify({ delta: "Partial" })}\n\n`);
      res.write(`event: done\ndata: ${JSON.stringify({ text: "   " })}\n\n`);
      res.end();
    });

    const res = await phrase(
      { kind: "status", facts: { balancePercent: 82, cp: 230, profileLikelyLow: false } },
      { serverUrl: url, token: "tok" },
      () => undefined,
    );
    expect(res.text).toBeUndefined();
    expect(res.error).toBe("Empty response from server");
  });

  it("gives up on an answer far longer than asked, streamed or not", async () => {
    const long = "Keep breathing, stay calm and seated. ".repeat(60);
    const streamed = await startHttp((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (let i = 0; i < 60; i++) res.write(`event: delta\ndata: ${JSON.stringify({ delta: long.slice(0, 38) })}\n\n`);
      res.end(`event: done\ndata: ${JSON.stringify({ text: "Short." })}\n\n`);
    });
    const plain = await startHttp((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ text: long }));
    });
    const partials: string[] = [];
    for (const url of [streamed, plain]) {
      const res = await phrase(
        { kind: "status", facts: { balancePercent: 82, cp: 230, profileLikelyLow: false } },
        { serverUrl: url, token: "tok" },
        (partial) => partials.push(partial),
      );
      expect(res).toMatchObject({ error: "Answer too long" });
      expect(res.text).toBeUndefined();
    }
    expect(Math.max(...partials.map((p) => p.length))).toBeLessThanOrEqual(2000);
  });

  it("bounds only the first text with timeoutMs and allows the full answer to finish later", async () => {
    vi.useFakeTimers();
    const encoder = new TextEncoder();
    vi.stubGlobal("fetch", async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          setTimeout(() => controller.enqueue(encoder.encode(`event: delta\ndata: ${JSON.stringify({ delta: "Yes, " })}\n\n`)), 3000);
          setTimeout(() => {
            controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({ text: "Yes, go hard." })}\n\n`));
            controller.close();
          }, 7000);
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    });

    const pending = phrase(
      { kind: "status", facts: { balancePercent: 82, cp: 230, profileLikelyLow: false } },
      { serverUrl: "http://example.invalid", token: "tok" },
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(7500);
    const res = await pending;
    expect(res.error).toBeUndefined();
    expect(res.text).toBe("Yes, go hard.");
  });

  it("times out when no text arrives within the first-text timeout", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")));
      });
    });

    const pending = phrase(
      { kind: "status", facts: { balancePercent: 82, cp: 230, profileLikelyLow: false } },
      { serverUrl: "http://example.invalid", token: "tok" },
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(5100);
    const res = await pending;
    expect(res.text).toBeUndefined();
    expect(res.error).toBe("Server too slow");
  });

  it("times out when a started stream stalls past the total timeout", async () => {
    vi.useFakeTimers();
    const encoder = new TextEncoder();
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`event: delta\ndata: ${JSON.stringify({ delta: "Yes, " })}\n\n`));
          init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason ?? new Error("aborted")));
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    });

    const pending = phrase(
      { kind: "status", facts: { balancePercent: 82, cp: 230, profileLikelyLow: false } },
      { serverUrl: "http://example.invalid", token: "tok" },
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(12_100);
    const res = await pending;
    expect(res.text).toBeUndefined();
    expect(res.error).toBe("Server too slow");
  });
});

describe("server stream errors and AnthropicLlm", () => {
  it("sends error instead of done when completeStream fails after emitting deltas", async () => {
    const llm: Llm = {
      async complete() {
        return "Unused";
      },
      async completeStream(_input, onDelta) {
        onDelta("Partial answer ");
        throw new Error("upstream cut");
      },
    };
    const server = createCoachServer({ llm, tokens: new Set(["tok"]) });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/phrase`;

    const res = await fetch(url, {
      method: "POST",
      headers: { authorization: "Bearer tok", accept: "text/event-stream" },
      body: JSON.stringify({ kind: "status", facts: { balancePercent: 82, cp: 230, profileLikelyLow: false } }),
    });
    const body = await res.text();
    expect(body).toContain("event: delta");
    expect(body).toContain("event: error");
    expect(body).not.toContain("event: done");
  });

  it("sends error instead of done when completeStream returns empty text", async () => {
    const llm: Llm = {
      async complete() {
        return "Unused";
      },
      async completeStream() {
        return "   ";
      },
    };
    const server = createCoachServer({ llm, tokens: new Set(["tok"]) });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/phrase`;

    const res = await fetch(url, {
      method: "POST",
      headers: { authorization: "Bearer tok", accept: "text/event-stream" },
      body: JSON.stringify({ kind: "status", facts: { balancePercent: 82, cp: 230, profileLikelyLow: false } }),
    });
    const body = await res.text();
    expect(body).toContain("event: error");
    expect(body).not.toContain("event: done");
  });

  it("throws when Anthropic stream sends an error event after partial text", async () => {
    vi.stubGlobal("fetch", async () =>
      sseResponse([
        `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "Hold " } })}\n\n`,
        `event: error\ndata: ${JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } })}\n\n`,
      ]),
    );
    const llm = new AnthropicLlm("sk-test", "claude-haiku-4-5");
    await expect(llm.completeStream({ system: "s", user: "u" }, () => undefined)).rejects.toThrow("Overloaded");
  });

  it("throws when Anthropic stream ends without message_stop after partial text", async () => {
    vi.stubGlobal("fetch", async () =>
      sseResponse([
        `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "Hold " } })}\n\n`,
      ]),
    );
    const llm = new AnthropicLlm("sk-test", "claude-haiku-4-5");
    await expect(llm.completeStream({ system: "s", user: "u" }, () => undefined)).rejects.toThrow();
  });

  it("rejects an Anthropic answer cut at the token limit or declined", async () => {
    for (const reason of ["max_tokens", "refusal"]) {
      vi.stubGlobal("fetch", async () =>
        sseResponse([
          `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "Hold " } })}\n\n`,
          `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: reason } })}\n\n`,
          `event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`,
        ]),
      );
      const llm = new AnthropicLlm("sk-test", "claude-haiku-4-5");
      await expect(llm.completeStream({ system: "s", user: "u" }, () => undefined)).rejects.toThrow(reason);
    }
  });

  it("cancels the Anthropic request when the caller stops waiting", async () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
      signals.push(init.signal as AbortSignal);
      return new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
    });
    const llm = new AnthropicLlm("sk-test", "claude-haiku-4-5");
    const gone = new AbortController();
    const calls = [
      llm.complete({ system: "s", user: "u", signal: gone.signal }),
      llm.completeStream({ system: "s", user: "u", signal: gone.signal }, () => undefined),
    ];
    gone.abort(new Error("gone"));
    for (const call of calls) await expect(call).rejects.toThrow("gone");
    expect(signals.map((s) => s.aborted)).toEqual([true, true]);
  });

  it("lets AnthropicLlm finish after the first-text timeout once text has arrived", async () => {
    vi.useFakeTimers();
    const encoder = new TextEncoder();
    vi.stubGlobal("fetch", async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          setTimeout(
            () =>
              controller.enqueue(
                encoder.encode(
                  `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "Go now." } })}\n\n`,
                ),
              ),
            3000,
          );
          setTimeout(() => {
            controller.enqueue(encoder.encode(`event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`));
            controller.close();
          }, 6000);
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    });

    const llm = new AnthropicLlm("sk-test", "claude-haiku-4-5");
    const pending = llm.completeStream({ system: "s", user: "u" }, () => undefined);
    await vi.advanceTimersByTimeAsync(6500);
    await expect(pending).resolves.toBe("Go now.");
  });
});

describe("RaceEngine partial answer replacement", () => {
  function setupEngine(phraseImpl: (request: unknown, requestId?: string) => Promise<{ text?: string; error?: string; ms: number }>) {
    let emitDelta: ((delta: { requestId: string; text: string }) => void) | undefined;
    const mockCoach = {
      onCoachDelta: (cb: (delta: { requestId: string; text: string }) => void) => {
        emitDelta = cb;
        return () => {
          emitDelta = undefined;
        };
      },
      onGameProgress: () => () => undefined,
      onScreenReading: () => () => undefined,
      onScreenStatus: () => () => undefined,
      screenStatus: async () => ({ state: "idle" }),
      onRivals: () => () => undefined,
      onCourse: () => () => undefined,
      getLiveGame: async () => ({}),
      autosaveRace: async () => undefined,
      phrase: phraseImpl,
    };
    vi.stubGlobal("window", { coach: mockCoach });

    let changes = 0;
    const engine = new RaceEngine(
      { cp: 250, wPrime: 20000 },
      10_000,
      { kind: "sensors" },
      () => changes++,
    );
    engine.start();
    engine.readings.set("power", 220, Date.now());
    engine.session.addPower(220, performance.now() / 1000);
    return { engine, emitDelta: (requestId: string, text: string) => emitDelta?.({ requestId, text }), changes: () => changes };
  }

  it("clears partial streamed text when the phrase request returns an error", async () => {
    let resolvePhrase!: (value: { text?: string; error?: string; ms: number }) => void;
    const { engine, emitDelta } = setupEngine(
      () => new Promise((resolve) => (resolvePhrase = resolve)),
    );
    try {
      const askPromise = engine.ask("how am I doing?");
      emitDelta("req-1", "Partial sentence. Cut off");
      // Shown sentence by sentence: the one being written waits for its check.
      expect(engine.exchanges[0]?.text).toBe("Partial sentence.");

      resolvePhrase({ error: "Server too slow", ms: 5000 });
      const ex = await askPromise;

      expect(ex.text).toBeUndefined();
      expect(ex.error).toBe("Server too slow");
      expect(ex.ms).toBeDefined();
      expect(ex.quickText.length).toBeGreaterThan(0);
      expect(engine.journal().exchanges[0]?.text).toBeUndefined();
    } finally {
      engine.stop();
    }
  });

  it("clears partial streamed text when the phrase request throws", async () => {
    let rejectPhrase!: (reason: unknown) => void;
    const { engine, emitDelta } = setupEngine(
      () => new Promise((_resolve, reject) => (rejectPhrase = reject)),
    );
    try {
      const askPromise = engine.ask("how am I doing?");
      emitDelta("req-1", "Partial sentence. Then");
      expect(engine.exchanges[0]?.text).toBe("Partial sentence.");

      rejectPhrase(new Error("IPC failed"));
      const ex = await askPromise;

      expect(ex.text).toBeUndefined();
      expect(ex.error).toBe("IPC failed");
      expect(ex.ms).toBeDefined();
      expect(engine.journal().exchanges[0]?.text).toBeUndefined();
    } finally {
      engine.stop();
    }
  });
});
