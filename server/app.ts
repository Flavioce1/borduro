import http from "node:http";
import type { Llm } from "../src/coach/coach";
import { buildMessage, SYSTEM_PROMPT } from "../src/coach/prompt";
import { validateCoachRequest } from "../src/coach/request";

/**
 * Serveur minimal : verifie le jeton d'acces, verifie que la requete ne contient que des faits
 * calcules, puis demande au modele de les formuler (JSON ou streaming SSE).
 * Aucun fichier FIT ni serie de watts ne transite ici. La cle du modele ne quitte jamais ce serveur.
 */
export interface ServerOptions {
  llm: Llm;
  /** Jetons d'acces acceptes (COACH_TOKENS) : ils protegent la cle du modele et le quota. */
  tokens: ReadonlySet<string>;
  /** Nombre maximal de questions par heure et par jeton. */
  perHour?: number;
  log?: (line: string) => void;
}

const MAX_BODY_BYTES = 4096;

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

export function createCoachServer({
  llm,
  tokens,
  perHour = 120,
  log = () => undefined,
}: ServerOptions): http.Server {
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

    const token = req.headers.authorization?.replace(/^Bearer /, "") ?? "";
    const known = token !== "" && tokens.has(token);

    // Verification du jeton, utilisee par l'ecran d'installation et les reglages.
    if (req.method === "GET" && req.url === "/v1/me") {
      if (!known) return send(401, { error: "Jeton non reconnu." });
      const now = Date.now();
      pruneUsage(now);
      const used = (usage.get(token) ?? []).length;
      return send(200, { ok: true, perHour, remainingThisHour: Math.max(0, perHour - used) });
    }

    if (req.method !== "POST" || req.url !== "/v1/phrase") return send(404, { error: "Introuvable." });
    if (!known) return send(401, { error: "Jeton non reconnu." });

    const now = Date.now();
    pruneUsage(now);
    const recent = usage.get(token) ?? [];
    if (recent.length >= perHour) return send(429, { error: "Trop de questions cette heure-ci." });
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
