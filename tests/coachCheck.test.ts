import { afterEach, describe, expect, it, vi } from "vitest";
import { checkCoach } from "../app/main/coachCheck";
import { DEFAULT_SETTINGS, type Settings } from "../app/shared/settings";

/** "Save and ask a test question" in Settings: each failure must tell the rider what to fix. */

const settings = (patch: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, language: "en", ...patch });
const answer = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("asks nobody without an AI", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  expect(await checkCoach(settings({ aiMode: "none" }))).toEqual({ ok: true, message: "" });
  expect(fetch).not.toHaveBeenCalled();
});

describe("checking the Borduro server", () => {
  const server = settings({ aiMode: "server", serverUrl: "https://coach.example", token: "secret" });

  it("sends the token and says how many questions are left", async () => {
    const fetch = vi.fn(answer(200, { remainingThisHour: 118, perHour: 120 }));
    vi.stubGlobal("fetch", fetch);
    expect(await checkCoach(server)).toEqual({ ok: true, message: expect.stringContaining("118/120") });
    expect(fetch).toHaveBeenCalledWith("https://coach.example/v1/me", expect.objectContaining({ headers: { authorization: "Bearer secret" } }));
  });

  it("accepts an older server that does not give the quota", async () => {
    vi.stubGlobal("fetch", async () => new Response("ok"));
    expect(await checkCoach(server)).toEqual({ ok: true, message: "Server reachable, token accepted." });
  });

  it.each([
    [401, "access token was rejected"],
    [500, "error 500"],
  ])("explains a %i", async (status, message) => {
    vi.stubGlobal("fetch", answer(status, {}));
    expect(await checkCoach(server)).toEqual({ ok: false, message: expect.stringContaining(message) });
  });

  it("tells a rider without a server that they need none, and one who has it what to check", async () => {
    const fetch = vi.fn(async () => Promise.reject(new TypeError("fetch failed")));
    vi.stubGlobal("fetch", fetch);
    const { ok, message } = await checkCoach(server);
    expect(ok).toBe(false);
    expect(message).toMatch(/^No server answered at this address\. .*choose “No AI”.*npm run server/);
    fetch.mockClear();
    expect(await checkCoach({ ...server, serverUrl: "" })).toEqual({ ok: false, message: "Enter the address first." });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("checking the rider's own model", () => {
  const own = settings({ aiMode: "openai", openaiBaseUrl: "https://api.example/v1", openaiKey: "key", openaiModel: "small" });

  it.each<[string, Partial<Settings>, string]>([
    ["no address", { openaiBaseUrl: "" }, "Enter the address first."],
    ["no key", { openaiKey: "" }, "Enter your API key first."],
    ["no model", { openaiModel: "" }, "Choose a model first."],
  ])("asks for what is missing: %s", async (_name, patch, message) => {
    vi.stubGlobal("fetch", answer(200, { data: [] }));
    expect(await checkCoach({ ...own, ...patch })).toMatchObject({ ok: false, message });
  });

  it.each([
    [401, "rejected the API key"],
    [404, "Model or address not found"],
    [429, "rate limit or quota"],
    [500, "returned error 500"],
  ])("explains a %i of the provider", async (status, message) => {
    vi.stubGlobal("fetch", answer(status, {}));
    expect(await checkCoach(own)).toEqual({ ok: false, message: expect.stringContaining(message) });
  });

  it.each([
    ["an answer cut short", { choices: [{ delta: { content: "Hold" }, finish_reason: "length" }] }],
    ["nothing said", { choices: [{ delta: { content: "" }, finish_reason: "stop" }] }],
    ["an error without words", { error: {} }],
  ])("explains %s, without the names the code gives them", async (_name, event) => {
    vi.stubGlobal("fetch", async (url: string | URL) =>
      String(url).endsWith("/models") ? new Response("{}") : new Response(`data: ${JSON.stringify(event)}\n\n`, { headers: { "content-type": "text/event-stream" } }),
    );
    expect(await checkCoach(own)).toEqual({ ok: false, message: "The model gave no usable answer. Try again, or choose another model." });
  });

  it("asks Grok at its own address, and explains its refusals like another provider's", async () => {
    const grok = settings({ aiMode: "grok", grokKey: "xai-secret" });
    const chunk = { choices: [{ delta: { content: "Hold 250 watts." }, finish_reason: "stop" }] };
    const fetch = vi.fn(async (url: string | URL) =>
      String(url).endsWith("/models")
        ? new Response(JSON.stringify({ data: [{ id: "grok-4.7" }] }))
        : new Response(`data: ${JSON.stringify(chunk)}\n\n`, { headers: { "content-type": "text/event-stream" } }),
    );
    vi.stubGlobal("fetch", fetch);
    expect(await checkCoach({ ...grok, grokKey: "" })).toEqual({ ok: false, message: "Enter your API key first." });
    expect(fetch).not.toHaveBeenCalled();
    expect(await checkCoach(grok)).toEqual({ ok: true, message: expect.stringContaining("Hold 250 watts."), models: ["grok-4.7"] });
    expect(fetch.mock.calls.map(([url]) => String(url)).sort()).toEqual(["https://api.x.ai/v1/chat/completions", "https://api.x.ai/v1/models"]);
    vi.stubGlobal("fetch", answer(401, { error: "xai-secret" }));
    expect(await checkCoach(grok)).toEqual({ ok: false, message: "The provider rejected the API key." });
  });

  it.each<[string, Partial<Settings>, number, string]>([
    ["a model that answers in a race", {}, 6000, "6"],
    ["the same API on a local address", { openaiBaseUrl: "http://127.0.0.1:1234/v1" }, 20_000, "20"],
    ["Grok, not used during a race", { aiMode: "grok", grokKey: "xai-secret" }, 45_000, "45"],
  ])("waits as long as the rider will, then says how long and what to do: %s", async (_name, patch, waitMs, seconds) => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      url.endsWith("/models")
        ? Promise.resolve(new Response("{}"))
        : new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason as Error))),
    );
    const done = vi.fn();
    const check = checkCoach({ ...own, ...patch }).then(done);
    await vi.advanceTimersByTimeAsync(waitMs - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await check;
    expect(done).toHaveBeenCalledWith({ ok: false, message: `No answer after ${seconds} s. Try again or choose another model.` });
  });

  it("does not say that no answer came when one started but never ended", async () => {
    vi.useFakeTimers();
    const chunk = { choices: [{ delta: { content: "Hold" } }] };
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
      url.endsWith("/models")
        ? new Response("{}")
        : new Response(
            new ReadableStream({
              start(stream) {
                stream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(chunk)}\n\n`));
                init?.signal?.addEventListener("abort", () => stream.error(init.signal?.reason));
              },
            }),
          ),
    );
    const check = checkCoach(own);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await check).toEqual({ ok: false, message: "The answer took too long. Try again or choose another model." });
  });

  it("points to Ollama when no local model answers", async () => {
    vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("fetch failed")));
    const local = settings({ aiMode: "local", localBaseUrl: "http://127.0.0.1:11434/v1", localModel: "llama3.2" });
    expect(await checkCoach(local)).toEqual({ ok: false, message: expect.stringContaining("Ollama") });
  });

  it("shows the sample answer and the models to choose from", async () => {
    const chunk = { choices: [{ delta: { content: "Reserve at 64%, hold 250 watts." } }] };
    vi.stubGlobal("fetch", async (url: string | URL) =>
      String(url).endsWith("/models")
        ? new Response(JSON.stringify({ data: [{ id: "small" }, { id: "large" }] }))
        : new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } }),
    );
    const result = await checkCoach(own);
    expect(result.ok).toBe(true);
    expect(result.message).toContain("Reserve at 64%");
    expect(result.models).toEqual(expect.arrayContaining(["small", "large"]));
  });
});
