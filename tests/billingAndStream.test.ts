import { createHmac } from "node:crypto";
import fs from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { phrase } from "../app/main/coachClient";
import type { Llm } from "../src/coach/coach";
import { createCoachServer } from "../server/app";
import { verifyStripeSignature } from "../server/stripe";
import { SubscriptionStore } from "../server/subscriptions";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { force: true, recursive: true })));
});

function signStripe(payload: string, secret: string, ts = Math.floor(Date.now() / 1000)): string {
  const digest = createHmac("sha256", secret).update(`${ts}.${payload}`).digest("hex");
  return `t=${ts},v1=${digest}`;
}

describe("streaming SSE et abonnements Stripe (phase 6)", () => {
  it("diffuse la reponse en streaming SSE au client", async () => {
    const llm: Llm = {
      async complete() {
        return "Non utilise";
      },
      async completeStream(_input, onDelta) {
        onDelta("Oui, ");
        onDelta("vas-y ");
        onDelta("fort.");
        return "Oui, vas-y fort.";
      },
    };
    const server = createCoachServer({ llm, tokens: new Set(["stream-tok"]) });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      const partials: string[] = [];
      const res = await phrase(
        { kind: "status", facts: { balancePercent: 82, cp: 230, profileLikelyLow: false } },
        { serverUrl: url, token: "stream-tok" },
        (partial) => partials.push(partial),
      );
      expect(res.text).toBe("Oui, vas-y fort.");
      expect(partials).toEqual(["Oui, ", "Oui, vas-y ", "Oui, vas-y fort."]);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("verifie la signature HMAC Stripe et refuse les replays", () => {
    const secret = "whsec_test_secret";
    const body = Buffer.from(JSON.stringify({ id: "evt_1" }), "utf8");
    const now = 1_700_000_000;
    const good = signStripe(body.toString("utf8"), secret, now);
    expect(verifyStripeSignature(body, good, secret, { nowS: now + 10 })).toBe(true);
    expect(verifyStripeSignature(body, good, secret, { nowS: now + 600 })).toBe(false);
    expect(verifyStripeSignature(body, "t=1700000000,v1=deadbeef", secret, { nowS: now })).toBe(false);
  });

  it("active puis suspend un abonne via webhooks Stripe", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coach-subs-"));
    dirs.push(dir);
    const subsFile = path.join(dir, "subscribers.json");
    const store = new SubscriptionStore({ file: subsFile, defaultPerHour: 100 });
    const webhookSecret = "whsec_coach_test";
    const llm: Llm = { async complete() { return "OK."; } };

    const server = createCoachServer({
      llm,
      subscriptions: store,
      stripe: { webhookSecret },
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      // 1. Checkout complete -> cree un jeton actif
      const checkoutPayload = JSON.stringify({
        type: "checkout.session.completed",
        data: { object: { customer: "cus_123", subscription: "sub_456" } },
      });
      const r1 = await fetch(`${base}/v1/webhooks/stripe`, {
        method: "POST",
        headers: { "stripe-signature": signStripe(checkoutPayload, webhookSecret) },
        body: checkoutPayload,
      });
      expect(r1.status).toBe(200);
      const { token } = (await r1.json()) as { token: string };
      expect(token).toMatch(/^cc_/);

      // 2. /v1/me reconnait l'abonne et son quota
      const me1 = await fetch(`${base}/v1/me`, { headers: { authorization: `Bearer ${token}` } });
      expect(me1.status).toBe(200);
      const meData = (await me1.json()) as { ok: boolean; plan: string; remainingThisHour: number };
      expect(meData).toMatchObject({ ok: true, plan: "pro", remainingThisHour: 100 });

      // 3. Abonnement annule -> /v1/me renvoie 402
      const cancelPayload = JSON.stringify({
        type: "customer.subscription.deleted",
        data: { object: { customer: "cus_123" } },
      });
      const r2 = await fetch(`${base}/v1/webhooks/stripe`, {
        method: "POST",
        headers: { "stripe-signature": signStripe(cancelPayload, webhookSecret) },
        body: cancelPayload,
      });
      expect(r2.status).toBe(200);

      const me2 = await fetch(`${base}/v1/me`, { headers: { authorization: `Bearer ${token}` } });
      expect(me2.status).toBe(402);

      // Persistance verifiee au rechargement
      const reloaded = new SubscriptionStore({ file: subsFile });
      expect(reloaded.lookup(token)?.status).toBe("canceled");
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
