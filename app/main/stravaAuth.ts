import crypto from "node:crypto";
import http from "node:http";
import { getLanguage, t } from "../shared/i18n";

/**
 * Strava sign-in (OAuth 2.0) with the rider's own Strava API application.
 * Strava gives each developer application a client ID and secret; there is no shared Borduro application,
 * so no secret ships with the code. The browser sends the authorization code back to a one-shot server on
 * 127.0.0.1, which Strava accepts as a callback domain for local apps.
 */

export const STRAVA_WEB = "https://www.strava.com";
/** Own activities, private ones included (indoor rides are often private), and the weight for W/kg. */
export const STRAVA_SCOPE = "read,activity:read_all,profile:read_all";

export interface StravaTokens {
  accessToken: string;
  refreshToken: string;
  /** Expiry, in seconds since 1970 (Strava's `expires_at`). */
  expiresAt: number;
}

export interface StravaAccount extends StravaTokens {
  clientId: string;
  clientSecret: string;
  scope: string;
  athleteName?: string;
  weightKg?: number;
}

export function authorizeUrl(clientId: string, redirectUri: string, state: string, web = STRAVA_WEB): string {
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    approval_prompt: "auto",
    scope: STRAVA_SCOPE,
    state,
  });
  return `${web}/oauth/authorize?${query}`;
}

function page(message: string): string {
  const safe = message.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!doctype html><html lang="${getLanguage()}"><meta charset="utf-8"><title>Borduro</title><body style="font:16px system-ui;margin:3rem">${safe}</body>`;
}

/**
 * Waits for the browser to come back from Strava on http://127.0.0.1:<port>/callback.
 * Resolves with the authorization code and the scope the rider accepted.
 */
export function waitForAuthorization(options: {
  clientId: string;
  open: (url: string) => void | Promise<void>;
  timeoutMs?: number;
  web?: string;
}): Promise<{ code: string; scope: string; redirectUri: string }> {
  const state = crypto.randomBytes(16).toString("hex");
  return new Promise((resolve, reject) => {
    let redirectUri = "";
    const server = http.createServer((req, res) => {
      const target = req.url ?? "/";
      const base = "http://127.0.0.1";
      // Any program of this computer can send a request here: one that is not an address must not stop the app.
      const url = URL.canParse(target, base) ? new URL(target, base) : undefined;
      if (url?.pathname !== "/callback") {
        res.writeHead(404).end();
        return;
      }
      const finish = (status: number, message: string, outcome: () => void) => {
        res.writeHead(status, { "content-type": "text/html; charset=utf-8" }).end(page(message));
        clearTimeout(timer);
        server.close();
        outcome();
      };
      if (url.searchParams.get("state") !== state) {
        res.writeHead(400).end();
        return; // Not our request: keep waiting for the right one.
      }
      const error = url.searchParams.get("error");
      const code = url.searchParams.get("code");
      if (error || !code) {
        finish(200, t("Strava access was not granted. You can close this tab."), () =>
          reject(new Error(t("Strava access was not granted."))),
        );
        return;
      }
      const scope = url.searchParams.get("scope") ?? "";
      finish(200, t("Borduro is connected to Strava. You can close this tab."), () => resolve({ code, scope, redirectUri }));
    });
    const timer = setTimeout(() => {
      server.close();
      reject(new Error(t("No answer from Strava within 5 minutes.")));
    }, options.timeoutMs ?? 5 * 60_000);
    const notOpened = (e: unknown) => {
      console.error("The sign-in page of Strava could not be opened:", e);
      clearTimeout(timer);
      server.close();
      reject(new Error(t("The sign-in page of Strava could not be opened in your browser.")));
    };
    server.on("error", notOpened);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      redirectUri = `http://127.0.0.1:${port}/callback`;
      Promise.resolve(options.open(authorizeUrl(options.clientId, redirectUri, state, options.web))).catch(notOpened);
    });
  });
}

/** True if the accepted scope lets Borduro read the rider's activities. */
export const canReadActivities = (scope: string) => scope.split(",").some((s) => s === "activity:read" || s === "activity:read_all");

/** The rider reads why Strava did not answer: the program's own words ("fetch failed") would not help them. */
export const askStrava = (url: string, init: RequestInit): Promise<Response> =>
  fetch(url, init).catch(() => {
    throw new Error(t("Strava could not be reached: check your Internet connection."));
  });

/** What Strava answered; the sign-in page of a public Wi-Fi, for one, answers in its place with a page. */
export const stravaJson = (res: Response): Promise<unknown> =>
  res.json().catch(() => {
    throw new Error(t("Unexpected answer from Strava."));
  });

async function tokenRequest(web: string, form: Record<string, string>, signal?: AbortSignal): Promise<{ tokens: StravaTokens; body: Record<string, unknown> }> {
  const timeout = AbortSignal.timeout(10_000);
  const res = await askStrava(`${web}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  });
  if (res.status === 400 || res.status === 401) throw new Error(t("Strava rejected the client ID or secret."));
  if (!res.ok) throw new Error(t("Strava returned error {status}.", { status: res.status }));
  const body = ((await stravaJson(res)) ?? {}) as Record<string, unknown>;
  const { access_token, refresh_token, expires_at } = body;
  if (typeof access_token !== "string" || typeof refresh_token !== "string" || typeof expires_at !== "number") {
    throw new Error(t("Unexpected answer from Strava."));
  }
  return { tokens: { accessToken: access_token, refreshToken: refresh_token, expiresAt: expires_at }, body };
}

/** Exchanges the authorization code for tokens. */
export async function exchangeCode(clientId: string, clientSecret: string, code: string, web = STRAVA_WEB) {
  return tokenRequest(web, { client_id: clientId, client_secret: clientSecret, code, grant_type: "authorization_code" });
}

/** New tokens when the access token expires within `marginS` seconds; the same account otherwise. */
export async function refreshIfNeeded(
  account: StravaAccount,
  nowMs = Date.now(),
  web = STRAVA_WEB,
  marginS = 300,
  signal?: AbortSignal,
): Promise<StravaAccount> {
  if (account.expiresAt - marginS > nowMs / 1000) return account;
  const { tokens } = await tokenRequest(web, {
    client_id: account.clientId,
    client_secret: account.clientSecret,
    refresh_token: account.refreshToken,
    grant_type: "refresh_token",
  }, signal);
  return { ...account, ...tokens };
}

/** Name and weight of the signed-in rider (weight only with the profile:read_all scope). */
export async function fetchAthlete(accessToken: string, api = `${STRAVA_WEB}/api/v3`): Promise<{ athleteName?: string; weightKg?: number }> {
  try {
    const res = await fetch(`${api}/athlete`, { headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return {};
    const a = (await res.json()) as { firstname?: unknown; lastname?: unknown; weight?: unknown };
    const athleteName = [a.firstname, a.lastname].filter((s): s is string => typeof s === "string" && s.length > 0).join(" ") || undefined;
    const weightKg = typeof a.weight === "number" && a.weight >= 30 && a.weight <= 200 ? Math.round(a.weight * 10) / 10 : undefined;
    return { ...(athleteName && { athleteName }), ...(weightKg !== undefined && { weightKg }) };
  } catch {
    return {};
  }
}

/** Full sign-in: browser, code, tokens, rider name and weight. */
export async function connectStrava(options: {
  clientId: string;
  clientSecret: string;
  open: (url: string) => void | Promise<void>;
  timeoutMs?: number;
  web?: string;
  api?: string;
}): Promise<StravaAccount> {
  const clientId = options.clientId.trim();
  const clientSecret = options.clientSecret.trim();
  if (!/^\d+$/.test(clientId) || !clientSecret) throw new Error(t("Enter the client ID and client secret of your Strava API application."));
  const web = options.web ?? STRAVA_WEB;
  const { code, scope } = await waitForAuthorization({ clientId, open: options.open, timeoutMs: options.timeoutMs, web });
  if (!canReadActivities(scope)) throw new Error(t("Borduro needs access to your activities: tick “View data about your activities” on Strava."));
  const { tokens } = await exchangeCode(clientId, clientSecret, code, web);
  const athlete = await fetchAthlete(tokens.accessToken, options.api ?? `${web}/api/v3`);
  return { clientId, clientSecret, scope, ...tokens, ...athlete };
}

/**
 * Revokes Borduro's access on Strava; false when Strava did not confirm it. The local tokens are deleted anyway, so the
 * rider is then told to remove the access on Strava's site. An access token lasts six hours: an expired one is renewed
 * first, or Strava refuses the request.
 */
export async function revokeAccess(account: StravaAccount, web = STRAVA_WEB): Promise<boolean> {
  try {
    const { accessToken } = await refreshIfNeeded(account, Date.now(), web);
    const res = await fetch(`${web}/oauth/deauthorize`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ access_token: accessToken }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
