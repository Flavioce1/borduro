import type { AddressInfo } from "node:net";
import net from "node:net";
import type http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCoachServer } from "../server/app";
import { readConfig } from "../server/config";
import type { LlmInput } from "../src/coach/coach";
import { validateCoachRequest } from "../src/coach/request";
import { forSeeds, type Random } from "./fixtures/random";

const TOKEN = "a-long-random-token";
const REQUESTS = [
  { kind: "status", language: "en", facts: { balancePercent: 64, cp: 250, profileLikelyLow: false, avg30s: 240 } },
  { kind: "free", language: "fr", facts: { question: "je mange quand ?", maxPower1minW: 500, maxPower5minW: 320, maxPower20minW: 280 } },
  { kind: "hold", language: "en", facts: { verdict: "GO", powerW: 260, current: true, holdS: 900 } },
];

let asked: LlmInput[] = [];
const listening: http.Server[] = [];
async function start(perHour: number): Promise<number> {
  const llm = {
    async complete(input: LlmInput) {
      asked.push(input);
      return "Go now.";
    },
  };
  const server = createCoachServer({ llm, tokens: new Set([TOKEN]), perHour });
  listening.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

const ask = async (port: number, body: BodyInit) =>
  (await fetch(`http://127.0.0.1:${port}/v1/phrase`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body })).status;

/** What the server should make of a body, from the documented limits alone. */
function expectedStatus(body: string): number {
  if (Buffer.byteLength(body) > 4096) return 413;
  try {
    validateCoachRequest(JSON.parse(body));
    return 200;
  } catch {
    return 400;
  }
}

describe("the coach server", () => {
  let port = 0;
  beforeAll(async () => {
    port = await start(1e6);
  });
  afterAll(() => {
    for (const server of listening) {
      server.closeAllConnections();
      server.close();
    }
  });

  it("refuses a damaged request without asking the model, and never passes on a field it does not know", async () => {
    await forSeeds(500, async (random: Random) => {
      const request = random.pick(REQUESTS);
      const sent = (random.chance(0.6) ? random.damageValue(request) : structuredClone(request)) as { facts?: unknown };
      for (const place of [sent, sent?.facts]) {
        if (place && typeof place === "object" && random.chance(0.5)) Object.assign(place, { [random.pick(["system", "messages", "fitFile", "note"])]: "UNKNOWN" });
      }
      const text = JSON.stringify(sent) ?? "";
      const body = random.chance(0.2) ? random.damageText(text) : random.chance(0.03) ? text.padEnd(random.int(4000, 20_000)) : text;
      asked = [];
      const status = await ask(port, body);
      expect(status).toBe(expectedStatus(Buffer.from(body).toString()));
      expect(asked).toHaveLength(status === 200 ? 1 : 0);
      expect(JSON.stringify(asked)).not.toContain("UNKNOWN");
      if (asked[0]) expect(asked[0].user).not.toMatch(/undefined|NaN|\[object/);
    });
  });

  it("survives anything sent in place of a request", async () => {
    const body = JSON.stringify(REQUESTS[0]);
    const request = Buffer.from(`POST /v1/phrase HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${TOKEN}\r\nContent-Length: ${body.length}\r\n\r\n${body}`);
    await forSeeds(200, async (random) => {
      const bytes = random.chance(0.8) ? random.damageBytes(request) : random.bytes(random.int(0, 300));
      const leavesAtOnce = random.chance(0.3);
      const answer = await new Promise<string>((resolve) => {
        let received = "";
        const socket = net.connect(port, "127.0.0.1", () => {
          socket.write(bytes);
          if (leavesAtOnce) socket.destroy();
          else socket.end();
        });
        socket.on("data", (data) => (received += data.toString("latin1")));
        socket.on("error", () => undefined);
        socket.on("close", () => resolve(received));
      });
      expect(answer).not.toMatch(/^HTTP\/1\.1 5/);
    });
    expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(200);
  });

  it("answers no more questions than the quota, even asked all at once, and as many as it allows", async () => {
    await forSeeds(15, async (random) => {
      const perHour = random.int(1, 6);
      const limited = await start(perHour);
      const bodies = random.list(14, () => (random.chance(0.8) ? JSON.stringify(REQUESTS[0]) : "{"));
      asked = [];
      const statuses = await Promise.all(bodies.map((body) => ask(limited, body)));
      const allowed = Math.min(perHour, bodies.filter((body) => body !== "{").length);
      expect(statuses.filter((status) => status === 200)).toHaveLength(allowed);
      expect(asked).toHaveLength(allowed);
    });
  });
});

describe("the server's configuration", () => {
  it("is refused with a reason, or usable: a quota, a port and a token that protects something", async () => {
    const values = ["", " ", "0", "1", "120", "1e3", "-5", "0x10", "NaN", "Infinity", " 8787 ", "٣", "127.0.0.1", "0.0.0.0", "::", "localhost", "dev-token", "short", TOKEN, `${TOKEN},short`, `, ,${TOKEN}`];
    await forSeeds(3000, (random) => {
      const env: Record<string, string> = {};
      for (const name of ["ANTHROPIC_API_KEY", "COACH_TOKENS", "HOST", "PORT", "COACH_PER_HOUR", "COACH_MODEL"]) {
        if (random.chance(0.85)) env[name] = random.chance(0.8) ? random.pick(values) : random.text(20);
      }
      let config;
      try {
        config = readConfig(env, false);
      } catch (e) {
        expect((e as Error).message).toMatch(/^(ANTHROPIC_API_KEY|COACH_TOKENS|PORT|COACH_PER_HOUR) /);
        return;
      }
      expect(config.port).toBeGreaterThanOrEqual(0);
      expect(config.port).toBeLessThanOrEqual(65_535);
      expect(config.perHour).toBeGreaterThanOrEqual(1);
      expect(config.tokens.size).toBeGreaterThan(0);
      if (!["127.0.0.1", "localhost"].includes(config.host)) expect([...config.tokens].filter((token) => token.length < 16)).toEqual([]);
    });
  });
});
