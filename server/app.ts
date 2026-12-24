import http from "node:http";
import type { Llm } from "../src/coach/coach";
import { buildPrompt } from "../src/coach/prompt";
import { validateCoachRequest } from "../src/coach/request";

/**
 * Minimal server: checks the access token, checks that the request contains only computed
 * facts, then asks the model to phrase them (JSON or SSE streaming).
 * No FIT file or power series ever passes through here. The model key never leaves this server.
 */
export interface ServerOptions {
  llm: Llm;
  /** Accepted access tokens (COACH_TOKENS): they protect the model key and the quota. */
  tokens: ReadonlySet<string>;
  /** Maximum number of questions per hour, per token. */
  perHour?: number;
  log?: (line: string) => void;
}

const MAX_BODY_BYTES = 4096;

/** What a refused request may still send, so that its client reads the answer instead of a cut connection. */
const MAX_IGNORED_BYTES = 65_536;

/** A question is under 2 KB: ten seconds is ample to receive one, and a connection left open costs memory. */
const RECEIVE_TIMEOUT_MS = 10_000;

/** Ignores the rest of a refused request, and cuts the connection when it goes on: anyone can send one, without a token. */
function ignoreRest(req: http.IncomingMessage): void {
  let ignored = 0;
  req.on("data", (chunk: Buffer) => {
    ignored += chunk.length;
    if (ignored > MAX_IGNORED_BYTES) req.socket.destroy();
  });
  // Reading the start of the body may have paused it.
  req.resume();
}

async function readBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > maxBytes) return undefined;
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

  const timeouts = {
    headersTimeout: RECEIVE_TIMEOUT_MS,
    requestTimeout: RECEIVE_TIMEOUT_MS,
    connectionsCheckingInterval: RECEIVE_TIMEOUT_MS / 2,
  };
  return http.createServer(timeouts, async (req, res) => {
    const send = (status: number, body: object) => {
      if (!req.complete) ignoreRest(req);
      res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(body));
    };

    try {
      if (req.method === "GET" && req.url === "/health") return send(200, { ok: true });

      const token = req.headers.authorization?.replace(/^Bearer /, "") ?? "";
      const known = token !== "" && tokens.has(token);

      // Token check, used by the setup screen and the settings.
      if (req.method === "GET" && req.url === "/v1/me") {
        if (!known) return send(401, { error: "Token not recognized." });
        const now = Date.now();
        pruneUsage(now);
        const used = (usage.get(token) ?? []).length;
        return send(200, { ok: true, perHour, remainingThisHour: Math.max(0, perHour - used) });
      }

      if (req.method !== "POST" || req.url !== "/v1/phrase") return send(404, { error: "Not found." });
      if (!known) return send(401, { error: "Token not recognized." });

      const now = Date.now();
      pruneUsage(now);
      if ((usage.get(token) ?? []).length >= perHour) return send(429, { error: "Too many questions this hour." });

      let rawBuf: Buffer | undefined;
      try {
        rawBuf = await readBody(req, MAX_BODY_BYTES);
      } catch {
        // The client disconnected during upload.
        return;
      }
      if (!rawBuf) return send(413, { error: "Request too large." });
      const raw = rawBuf.toString("utf8");

      let request;
      try {
        request = validateCoachRequest(JSON.parse(raw));
      } catch (e) {
        return send(400, { error: e instanceof Error ? e.message : "Invalid request." });
      }

      // Count the question only once validated; re-check in case another request passed during readBody.
      const acceptedAt = Date.now();
      pruneUsage(acceptedAt);
      const recent = usage.get(token) ?? [];
      if (recent.length >= perHour) return send(429, { error: "Too many questions this hour." });
      recent.push(acceptedAt);
      usage.set(token, recent);

      const wantsStream = (req.headers.accept ?? "").includes("text/event-stream") && typeof llm.completeStream === "function";
      const started = Date.now();
      // The rider closed the app or stopped waiting: stop the model instead of paying for the rest of the answer.
      const gone = new AbortController();
      res.once("close", () => {
        if (!res.writableFinished) gone.abort();
      });
      const input = { ...buildPrompt(request), signal: gone.signal };

      if (wantsStream && llm.completeStream) {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        try {
          const text = (
            await llm.completeStream(input, (delta) => {
              res.write(`event: delta\ndata: ${JSON.stringify({ delta })}\n\n`);
            })
          ).trim();
          if (!text) throw new Error("Empty model response");
          const ms = Date.now() - started;
          log(`${request.kind} stream ${ms} ms`);
          res.write(`event: done\ndata: ${JSON.stringify({ text, modelMs: ms })}\n\n`);
          res.end();
        } catch (e) {
          if (gone.signal.aborted) return log(`${request.kind} stream stopped: the client left`);
          log(`model error (stream): ${String(e)}`);
          res.write(`event: error\ndata: ${JSON.stringify({ error: "The model did not respond." })}\n\n`);
          res.end();
        }
        return;
      }

      try {
        const text = (await llm.complete(input)).trim();
        if (!text) throw new Error("Empty model response");
        const ms = Date.now() - started;
        log(`${request.kind} ${ms} ms`);
        return send(200, { text, modelMs: ms });
      } catch (e) {
        if (gone.signal.aborted) return log(`${request.kind} stopped: the client left`);
        log(`model error: ${String(e)}`);
        return send(502, { error: "The model did not respond." });
      }
    } catch (e) {
      log(`request error: ${String(e)}`);
      if (!res.headersSent) send(500, { error: "Internal server error." });
      else res.end();
    }
  });
}
