import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Llm } from "../src/coach/coach";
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
    expect(received).toContain("Energy reserve: 64%");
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
      expect(received).toContain("Heart rate: 140 bpm; 85% of the 165 bpm usual at critical power.");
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
});
