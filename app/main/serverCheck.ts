/** Checks that the server responds and accepts the access token. */
export async function checkServer(serverUrl: string, token: string): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(`${serverUrl}/v1/me`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) {
      let detail = "";
      try {
        const data = (await res.json()) as { remainingThisHour?: number; perHour?: number };
        if (typeof data.remainingThisHour === "number" && typeof data.perHour === "number") {
          detail = ` (${data.remainingThisHour}/${data.perHour} questions left this hour)`;
        }
      } catch {
        // Older server without details
      }
      return { ok: true, message: `Server reachable, token accepted${detail}.` };
    }
    if (res.status === 401) return { ok: false, message: "Server reachable, but the access token was rejected." };
    return { ok: false, message: `The server returned error ${res.status}.` };
  } catch {
    return { ok: false, message: "Server unreachable. Is it running (npm run server)?" };
  }
}
