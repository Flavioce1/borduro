import http from "node:http";
import type { Llm } from "../src/coach/coach";
import { buildMessage, SYSTEM_PROMPT } from "../src/coach/prompt";
import { validateCoachRequest } from "../src/coach/request";
import { createStripeCheckout, createStripePortal, verifyStripeSignature } from "./stripe";
import { SubscriptionStore, type SubscriptionStatus } from "./subscriptions";

/**
 * Serveur minimal : verifie l'abonne (jetons ou Stripe), verifie que la requete ne contient
 * que des faits calcules, puis demande au modele de les formuler (JSON ou streaming SSE).
 * Aucun fichier FIT ni serie de watts ne transite ici.
 */
export interface StripeOptions {
  secretKey?: string;
  priceId?: string;
  webhookSecret?: string;
  publicUrl?: string;
}

export interface ServerOptions {
  llm: Llm;
  /** Jetons d'abonnes statiques (developpement / auto-hebergement). */
  tokens?: ReadonlySet<string>;
  /** Registre d'abonnements persistant (Stripe + jetons). */
  subscriptions?: SubscriptionStore;
  stripe?: StripeOptions;
  /** Nombre maximal de questions par heure et par abonne. */
  perHour?: number;
  log?: (line: string) => void;
}

const MAX_BODY_BYTES = 4096;
const MAX_WEBHOOK_BYTES = 65_536;

async function readBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > maxBytes) {
      req.resume();
      return undefined;
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function mapStripeStatus(raw: unknown): SubscriptionStatus {
  if (raw === "active" || raw === "trialing") return "active";
  if (raw === "past_due" || raw === "unpaid") return "past_due";
  return "canceled";
}

export function createCoachServer({
  llm,
  tokens,
  subscriptions,
  stripe,
  perHour = 120,
  log = () => undefined,
}: ServerOptions): http.Server {
  const store = subscriptions ?? new SubscriptionStore({ staticTokens: tokens, defaultPerHour: perHour });
  const usage = new Map<string, number[]>();

  const pruneUsage = (now: number) => {
    for (const [key, timestamps] of usage) {
      const kept = timestamps.filter((t) => now - t < 3_600_000);
      if (kept.length === 0) usage.delete(key);
      else usage.set(key, kept);
    }
  };

  return http.createServer(async (req, res) => {
    const send = (status: number, body: object) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(body));
    };

    if (req.method === "GET" && req.url === "/health") return send(200, { ok: true });

    // Webhook Stripe : active/suspend les jetons automatiquement sur signature HMAC valide.
    if (req.method === "POST" && req.url === "/v1/webhooks/stripe") {
      if (!stripe?.webhookSecret) return send(501, { error: "Stripe non configuré sur ce serveur." });
      const rawBuf = await readBody(req, MAX_WEBHOOK_BYTES);
      if (!rawBuf) return send(413, { error: "Webhook trop gros." });
      const sig = typeof req.headers["stripe-signature"] === "string" ? req.headers["stripe-signature"] : undefined;
      if (!verifyStripeSignature(rawBuf, sig, stripe.webhookSecret)) {
        return send(400, { error: "Signature Stripe invalide." });
      }
      try {
        const event = JSON.parse(rawBuf.toString("utf8")) as {
          type?: string;
          data?: { object?: Record<string, unknown> };
        };
        const obj = event.data?.object ?? {};
        const customerId = typeof obj.customer === "string" ? obj.customer : undefined;
        if (event.type === "checkout.session.completed" && customerId) {
          const subId = typeof obj.subscription === "string" ? obj.subscription : undefined;
          const record = store.upsertFromStripe({ stripeCustomerId: customerId, stripeSubscriptionId: subId, status: "active" });
          log(`stripe checkout actif (${customerId})`);
          return send(200, { ok: true, token: record.token });
        }
        if (event.type === "customer.subscription.updated" && customerId) {
          const subId = typeof obj.id === "string" ? obj.id : undefined;
          store.upsertFromStripe({
            stripeCustomerId: customerId,
            stripeSubscriptionId: subId,
            status: mapStripeStatus(obj.status),
          });
          log(`stripe subscription updated (${customerId})`);
          return send(200, { ok: true });
        }
        if (event.type === "customer.subscription.deleted" && customerId) {
          store.updateCustomerStatus(customerId, "canceled");
          log(`stripe subscription canceled (${customerId})`);
          return send(200, { ok: true });
        }
        if (event.type === "invoice.payment_failed" && customerId) {
          store.updateCustomerStatus(customerId, "past_due");
          log(`stripe payment failed (${customerId})`);
          return send(200, { ok: true });
        }
        return send(200, { ok: true, ignored: true });
      } catch {
        return send(400, { error: "Payload webhook invalide." });
      }
    }

    if (req.method === "POST" && req.url === "/v1/billing/checkout") {
      if (!stripe?.secretKey || !stripe.priceId || !stripe.publicUrl) {
        return send(501, { error: "Facturation Stripe non configurée." });
      }
      const rawBuf = await readBody(req, MAX_BODY_BYTES);
      if (!rawBuf) return send(413, { error: "Requete trop grosse." });
      let email: string | undefined;
      try {
        const parsed = rawBuf.length > 0 ? (JSON.parse(rawBuf.toString("utf8")) as { email?: unknown }) : {};
        if (typeof parsed.email === "string" && parsed.email.includes("@")) email = parsed.email.trim();
      } catch {
        return send(400, { error: "Requete invalide." });
      }
      try {
        const session = await createStripeCheckout({
          secretKey: stripe.secretKey,
          priceId: stripe.priceId,
          successUrl: `${stripe.publicUrl}/abonnement/succes`,
          cancelUrl: `${stripe.publicUrl}/abonnement/annule`,
          customerEmail: email,
        });
        return send(200, session);
      } catch (e) {
        return send(502, { error: e instanceof Error ? e.message : "Erreur Stripe." });
      }
    }

    const token = req.headers.authorization?.replace(/^Bearer /, "") ?? "";
    const subscriber = store.lookup(token);

    // Verification de l'abonnement, utilisee par l'ecran d'installation et les reglages.
    if (req.method === "GET" && req.url === "/v1/me") {
      if (!subscriber) return send(401, { error: "Abonnement non reconnu." });
      if (subscriber.status !== "active") {
        return send(402, { error: `Abonnement ${subscriber.status === "past_due" ? "en attente de paiement" : "inactif"}.`, status: subscriber.status });
      }
      const now = Date.now();
      pruneUsage(now);
      const used = (usage.get(token) ?? []).length;
      return send(200, {
        ok: true,
        plan: subscriber.plan,
        status: subscriber.status,
        perHour: subscriber.perHour,
        remainingThisHour: Math.max(0, subscriber.perHour - used),
      });
    }

    if (req.method === "POST" && req.url === "/v1/billing/portal") {
      if (!subscriber || subscriber.status !== "active") return send(401, { error: "Abonnement non reconnu." });
      if (!stripe?.secretKey || !stripe.publicUrl || !subscriber.stripeCustomerId) {
        return send(501, { error: "Portail client indisponible pour ce jeton." });
      }
      try {
        const session = await createStripePortal({
          secretKey: stripe.secretKey,
          customerId: subscriber.stripeCustomerId,
          returnUrl: `${stripe.publicUrl}/abonnement`,
        });
        return send(200, session);
      } catch (e) {
        return send(502, { error: e instanceof Error ? e.message : "Erreur Stripe." });
      }
    }

    if (req.method !== "POST" || req.url !== "/v1/phrase") return send(404, { error: "Introuvable." });
    if (!subscriber) return send(401, { error: "Abonnement non reconnu." });
    if (subscriber.status !== "active") {
      return send(402, { error: "Abonnement inactif ou paiement en attente." });
    }

    const now = Date.now();
    pruneUsage(now);
    const recent = usage.get(token) ?? [];
    if (recent.length >= subscriber.perHour) return send(429, { error: "Trop de questions cette heure-ci." });
    recent.push(now);
    usage.set(token, recent);

    const rawBuf = await readBody(req, MAX_BODY_BYTES);
    if (!rawBuf) return send(413, { error: "Requete trop grosse." });
    const raw = rawBuf.toString("utf8");

    let request;
    try {
      request = validateCoachRequest(JSON.parse(raw));
    } catch (e) {
      return send(400, { error: e instanceof Error ? e.message : "Requete invalide." });
    }

    const wantsStream = (req.headers.accept ?? "").includes("text/event-stream") && typeof llm.completeStream === "function";
    const started = Date.now();

    if (wantsStream && llm.completeStream) {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      try {
        const text = (
          await llm.completeStream({ system: SYSTEM_PROMPT, user: buildMessage(request) }, (delta) => {
            res.write(`event: delta\ndata: ${JSON.stringify({ delta })}\n\n`);
          })
        ).trim();
        const ms = Date.now() - started;
        log(`${request.kind} stream ${ms} ms`);
        res.write(`event: done\ndata: ${JSON.stringify({ text, modelMs: ms })}\n\n`);
        res.end();
      } catch (e) {
        log(`erreur modele stream : ${String(e)}`);
        res.write(`event: error\ndata: ${JSON.stringify({ error: "Le modele n'a pas repondu." })}\n\n`);
        res.end();
      }
      return;
    }

    try {
      const text = (await llm.complete({ system: SYSTEM_PROMPT, user: buildMessage(request) })).trim();
      const ms = Date.now() - started;
      log(`${request.kind} ${ms} ms`);
      return send(200, { text, modelMs: ms });
    } catch (e) {
      log(`erreur modele : ${String(e)}`);
      return send(502, { error: "Le modele n'a pas repondu." });
    }
  });
}
