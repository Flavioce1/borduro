import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Llm, LlmInput } from "../src/coach/coach";
import { createCoachServer } from "../server/app";

let received = "";
const llm: Llm = {
  async complete({ user }) {
    received = user;
    return " Yes, go. ";
  },
};
const server = createCoachServer({ llm, tokens: new Set(["abc"]), perHour: 2 });
let url = "";

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/phrase`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const facts = { balancePercent: 64, cp: 185, profileLikelyLow: false, avg30s: 240 };
const post = (body: unknown, token = "abc") =>
  fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) });

describe("coach server", () => {
  it("rejects an unknown token", async () => {
    expect((await post({ kind: "status", facts }, "intruder")).status).toBe(401);
  });

  it("phrases valid facts without forwarding extra fields", async () => {
    const res = await post({ kind: "status", facts: { ...facts, watts: [1, 2, 3] } });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { text: string }).text).toBe("Yes, go.");
    expect(received).toContain("Energy reserve: 64 percent");
    expect(received).not.toContain("1,2,3");
  });

  it("checks a token without asking a question", async () => {
    const me = (token: string) => fetch(url.replace("/v1/phrase", "/v1/me"), { headers: { authorization: `Bearer ${token}` } });
    expect((await me("abc")).status).toBe(200);
    expect((await me("intruder")).status).toBe(401);
  });

  it("rejects an invalid request without counting it toward the quota", async () => {
    expect((await post({ kind: "status", facts: { cp: "a lot" } })).status).toBe(400);
    const me = await fetch(url.replace("/v1/phrase", "/v1/me"), { headers: { authorization: "Bearer abc" } });
    expect(((await me.json()) as { remainingThisHour: number }).remainingThisHour).toBe(1);
  });

  it("limits the number of valid questions", async () => {
    // 2 per hour: the first test used 1 slot and the invalid request did not count.
    expect((await post({ kind: "status", facts })).status).toBe(200);
    expect((await post({ kind: "status", facts })).status).toBe(429);
  });

  it("phrases a free question with the rider and the ride, and rejects a bad context", async () => {
    const other = createCoachServer({ llm, tokens: new Set(["ctx"]), perHour: 10 });
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
    const otherUrl = `http://127.0.0.1:${(other.address() as AddressInfo).port}/v1/phrase`;
    const send = (body: unknown) =>
      fetch(otherUrl, { method: "POST", headers: { authorization: "Bearer ctx" }, body: JSON.stringify(body) });
    const request = {
      kind: "free",
      language: "fr",
      mode: "ride",
      facts: { question: "je mange maintenant ?", maxPower1minW: 500, maxPower5minW: 300, maxPower20minW: 263 },
      rider: { cpW: 250, wPrimeKJ: 20, profileRides: 40, weekRides: 4, weekHours: 6, weekKm: 180, monthHours: 22, monthKm: 650, hrAtCp: 165 },
      live: { balancePercent: 70, powerW: 180, avg30sW: 182, hr: 140, elapsedS: 5400, doneKm: 50 },
    };
    try {
      expect((await send(request)).status).toBe(200);
      expect(received).toContain('Question (the rider\'s own words): "je mange maintenant ?"');
      expect(received).toContain("Session: a ride, no finish line.");
      expect(received).toContain("Heart rate: 140 pulsations; 85 pour cent of the 165 pulsations usual at threshold power.");
      expect((await send({ ...request, live: { ...request.live, hr: 999 } })).status).toBe(400);
      expect((await send({ ...request, facts: { ...request.facts, question: "<b>hi</b>" } })).status).toBe(400);
    } finally {
      await new Promise<void>((r) => other.close(() => r()));
    }
  });

  it("rejects a body that is too large in UTF-8 bytes", async () => {
    const bigServer = createCoachServer({ llm, tokens: new Set(["big"]), perHour: 10 });
    await new Promise<void>((r) => bigServer.listen(0, "127.0.0.1", r));
    const bigUrl = `http://127.0.0.1:${(bigServer.address() as AddressInfo).port}/v1/phrase`;
    try {
      // 2500 multi-byte characters = > 5000 bytes (> 4096) but < 4096 in .length
      const res = await fetch(bigUrl, {
        method: "POST",
        headers: { authorization: "Bearer big" },
        body: JSON.stringify({ pad: "é".repeat(2500) }),
      });
      expect(res.status).toBe(413);
    } finally {
      await new Promise<void>((r) => bigServer.close(() => r()));
    }
  });

  it.each([
    ["without a token", "intruder", "401"],
    ["with a token", "abc", "413"],
  ])("cuts a refused request that goes on sending (%s)", async (_name, token, status) => {
    const own = createCoachServer({ llm, tokens: new Set(["abc"]) });
    await new Promise<void>((r) => own.listen(0, "127.0.0.1", r));
    try {
      const socket = net.connect((own.address() as AddressInfo).port, "127.0.0.1");
      let answer = "";
      socket.on("data", (d) => (answer += d.toString()));
      socket.on("error", () => undefined);
      socket.write(`POST /v1/phrase HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${token}\r\nContent-Length: 1000000000\r\n\r\n`);
      socket.write("x".repeat(5000));
      // A little more than allowed is ignored: the client gets its answer.
      await vi.waitFor(() => expect(answer).toContain(`HTTP/1.1 ${status}`));
      expect(socket.destroyed).toBe(false);
      const closed = new Promise<void>((r) => socket.once("close", () => r()));
      const flood = setInterval(() => socket.write("x".repeat(20_000)), 5);
      await closed;
      clearInterval(flood);
    } finally {
      await new Promise<void>((r) => own.close(() => r()));
    }
  });

  it("does not wait minutes for a request that never ends", () => {
    expect(server.headersTimeout).toBe(10_000);
    expect(server.requestTimeout).toBe(10_000);
  });

  it("reports an empty model answer as an error", async () => {
    const silent: Llm = { complete: async () => "  " };
    const own = createCoachServer({ llm: silent, tokens: new Set(["abc"]) });
    await new Promise<void>((r) => own.listen(0, "127.0.0.1", r));
    try {
      const res = await fetch(`http://127.0.0.1:${(own.address() as AddressInfo).port}/v1/phrase`, {
        method: "POST",
        headers: { authorization: "Bearer abc" },
        body: JSON.stringify({ kind: "status", facts }),
      });
      expect(res.status).toBe(502);
    } finally {
      await new Promise<void>((r) => own.close(() => r()));
    }
  });

  it("stays alive when a client aborts mid-upload", async () => {
    const abortServer = createCoachServer({ llm, tokens: new Set(["abort"]), perHour: 10 });
    await new Promise<void>((r) => abortServer.listen(0, "127.0.0.1", r));
    const port = (abortServer.address() as AddressInfo).port;
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const req = http.request({
        hostname: "127.0.0.1",
        port,
        path: "/v1/phrase",
        method: "POST",
        headers: {
          authorization: "Bearer abort",
          "content-length": "100",
        },
      });
      req.on("error", () => undefined);
      req.write('{"kind":');
      await new Promise<void>((r) => setTimeout(r, 20));
      req.destroy();
      await new Promise<void>((r) => setTimeout(r, 50));

      expect(unhandled).toEqual([]);
      const health = await fetch(`http://127.0.0.1:${port}/health`);
      expect(health.status).toBe(200);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      await new Promise<void>((r) => abortServer.close(() => r()));
    }
  });

  it.each([
    ["streaming", "text/event-stream"],
    ["plain", "application/json"],
  ])("stops the model when the client leaves (%s)", async (_name, accept) => {
    let signal: AbortSignal | undefined;
    const stopped = new Promise<string>((resolve) => {
      const wait = (input: LlmInput) => {
        signal = input.signal;
        return new Promise<string>((_resolve, reject) => {
          input.signal?.addEventListener("abort", () => reject(new Error("stopped")));
        });
      };
      const slow: Llm = { complete: wait, completeStream: wait };
      const lines: string[] = [];
      const slowServer = createCoachServer({
        llm: slow,
        tokens: new Set(["gone"]),
        log: (line) => {
          lines.push(line);
          slowServer.close(() => resolve(lines.join()));
        },
      });
      slowServer.listen(0, "127.0.0.1", async () => {
        const leave = new AbortController();
        const pending = fetch(`http://127.0.0.1:${(slowServer.address() as AddressInfo).port}/v1/phrase`, {
          method: "POST",
          headers: { authorization: "Bearer gone", accept },
          body: JSON.stringify({ kind: "status", facts }),
          signal: leave.signal,
        }).then((res) => res.text());
        pending.catch(() => undefined);
        while (!signal) await new Promise((r) => setTimeout(r, 5));
        leave.abort();
      });
    });
    expect(await stopped).toContain("the client left");
    expect(signal?.aborted).toBe(true);
  });

  it("does not stop the model of an answer that arrives", async () => {
    let signal: AbortSignal | undefined;
    const quick: Llm = {
      async complete(input) {
        signal = input.signal;
        return "Go.";
      },
    };
    const quickServer = createCoachServer({ llm: quick, tokens: new Set(["quick"]) });
    await new Promise<void>((r) => quickServer.listen(0, "127.0.0.1", r));
    try {
      const res = await fetch(`http://127.0.0.1:${(quickServer.address() as AddressInfo).port}/v1/phrase`, {
        method: "POST",
        headers: { authorization: "Bearer quick" },
        body: JSON.stringify({ kind: "status", facts }),
      });
      expect(((await res.json()) as { text: string }).text).toBe("Go.");
      expect(signal?.aborted).toBe(false);
    } finally {
      await new Promise<void>((r) => quickServer.close(() => r()));
    }
  });

  it("responds 500 on unexpected handler errors without rejecting", async () => {
    const brokenTokens = {
      has() {
        throw new Error("boom");
      },
    } as unknown as ReadonlySet<string>;
    const errServer = createCoachServer({ llm, tokens: brokenTokens, perHour: 10 });
    await new Promise<void>((r) => errServer.listen(0, "127.0.0.1", r));
    const errUrl = `http://127.0.0.1:${(errServer.address() as AddressInfo).port}/v1/phrase`;
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const res = await fetch(errUrl, {
        method: "POST",
        headers: { authorization: "Bearer any" },
        body: "{}",
      });
      expect(res.status).toBe(500);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      await new Promise<void>((r) => errServer.close(() => r()));
    }
  });
});
