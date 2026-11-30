import http from "node:http";
import type { Llm } from "../src/coach/coach";
import { buildMessage, SYSTEM_PROMPT } from "../src/coach/prompt";
import { validateCoachRequest } from "../src/coach/request";

/**
 * Serveur minimal : verifie l'abonne, verifie que la requete ne contient que des faits,
 * puis demande au modele de les formuler. Il ne stocke rien.
 */
export interface ServerOptions {
  llm: Llm;
  /** Jetons d'abonnes acceptes (en attendant Stripe). */
  tokens: ReadonlySet<string>;
  /** Nombre maximal de questions par heure et par abonne. */
  perHour?: number;
  log?: (line: string) => void;
}

const MAX_BODY_BYTES = 4096;

export function createCoachServer({ llm, tokens, perHour = 120, log = () => undefined }: ServerOptions): http.Server {
  const usage = new Map<string, number[]>();

  return http.createServer(async (req, res) => {
    const send = (status: number, body: object) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(body));
    };

    if (req.method === "GET" && req.url === "/health") return send(200, { ok: true });

    const token = req.headers.authorization?.replace(/^Bearer /, "") ?? "";
    const known = tokens.has(token);
    // Verification de l'abonnement, utilisee par l'ecran d'installation.
    if (req.method === "GET" && req.url === "/v1/me") {
      return known ? send(200, { ok: true }) : send(401, { error: "Abonnement non reconnu." });
    }
    if (req.method !== "POST" || req.url !== "/v1/phrase") return send(404, { error: "Introuvable." });
    if (!known) return send(401, { error: "Abonnement non reconnu." });

    const now = Date.now();
    const recent = (usage.get(token) ?? []).filter((t) => now - t < 3_600_000);
    if (recent.length >= perHour) return send(429, { error: "Trop de questions cette heure-ci." });
    recent.push(now);
    usage.set(token, recent);

    let raw = "";
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > MAX_BODY_BYTES) return send(413, { error: "Requete trop grosse." });
    }

    let request;
    try {
      request = validateCoachRequest(JSON.parse(raw));
    } catch (e) {
      return send(400, { error: e instanceof Error ? e.message : "Requete invalide." });
    }

    const started = Date.now();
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
