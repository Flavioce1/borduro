import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Llm } from "../src/coach/coach";
import { createCoachServer } from "../server/app";

let received = "";
const llm: Llm = {
  async complete({ user }) {
    received = user;
    return " Oui, vas-y. ";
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

describe("serveur coach", () => {
  it("refuse un abonne inconnu", async () => {
    expect((await post({ kind: "status", facts }, "pirate")).status).toBe(401);
  });

  it("reformule des faits valides, sans transmettre les champs en trop", async () => {
    const res = await post({ kind: "status", facts: { ...facts, watts: [1, 2, 3] } });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { text: string }).text).toBe("Oui, vas-y.");
    expect(received).toContain("Reserve d'energie : 64 %");
    expect(received).not.toContain("1,2,3");
  });

  it("verifie un abonnement sans poser de question", async () => {
    const me = (token: string) => fetch(url.replace("/v1/phrase", "/v1/me"), { headers: { authorization: `Bearer ${token}` } });
    expect((await me("abc")).status).toBe(200);
    expect((await me("pirate")).status).toBe(401);
  });

  it("refuse une requete invalide", async () => {
    expect((await post({ kind: "status", facts: { cp: "beaucoup" } })).status).toBe(400);
  });

  it("limite le nombre de questions", async () => {
    // 2 par heure : ce jeton a deja pose 2 questions dans les tests precedents.
    expect((await post({ kind: "status", facts })).status).toBe(429);
  });

  it("refuse un corps trop volumineux en octets UTF-8", async () => {
    const bigServer = createCoachServer({ llm, tokens: new Set(["big"]), perHour: 10 });
    await new Promise<void>((r) => bigServer.listen(0, "127.0.0.1", r));
    const bigUrl = `http://127.0.0.1:${(bigServer.address() as AddressInfo).port}/v1/phrase`;
    try {
      // 2500 caracteres multi-octets = > 5000 octets (> 4096) mais < 4096 en .length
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
