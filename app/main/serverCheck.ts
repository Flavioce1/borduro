import { t } from "../shared/i18n";

/** Checks that the server responds and accepts the access token. */
export async function checkServer(serverUrl: string, token: string): Promise<{ ok: boolean; message: string }> {
  if (!serverUrl) return { ok: false, message: t("Enter the address first.") };
  try {
    const res = await fetch(`${serverUrl}/v1/me`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) {
      try {
        const data = (await res.json()) as { remainingThisHour?: number; perHour?: number };
        if (typeof data.remainingThisHour === "number" && typeof data.perHour === "number") {
          return {
            ok: true,
            message: t("Server reachable, token accepted ({remaining}/{perHour} questions left this hour).", {
              remaining: data.remainingThisHour,
              perHour: data.perHour,
            }),
          };
        }
      } catch {
        // Older server without details
      }
      return { ok: true, message: t("Server reachable, token accepted.") };
    }
    if (res.status === 401) return { ok: false, message: t("Server reachable, but the access token was rejected.") };
    return { ok: false, message: t("The server returned error {status}.", { status: res.status }) };
  } catch {
    return {
      ok: false,
      message: t("No server answered at this address. If you do not run a Borduro server yourself, choose “No AI” above: the coach does not need one. If you do, check the address and that it is started (npm run server)."),
    };
  }
}
