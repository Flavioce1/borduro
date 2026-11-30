import type { CoachRequest } from "../../src/coach/request";

/**
 * Envoie les faits au serveur et recoit la phrase du coach.
 * L'application ne connait que l'adresse du serveur et le jeton d'abonne : jamais la cle du modele.
 */
export interface PhraseResult {
  text?: string;
  error?: string;
  /** Duree totale de l'aller-retour, en millisecondes. */
  ms: number;
}

export async function phrase(
  request: CoachRequest,
  config: { serverUrl: string; token: string; timeoutMs?: number },
): Promise<PhraseResult> {
  const started = Date.now();
  try {
    const res = await fetch(`${config.serverUrl}/v1/phrase`, {
      method: "POST",
      signal: AbortSignal.timeout(config.timeoutMs ?? 3000),
      headers: { "content-type": "application/json", authorization: `Bearer ${config.token}` },
      body: JSON.stringify(request),
    });
    const body = (await res.json()) as { text?: string; error?: string };
    if (!res.ok || !body.text) return { error: body.error ?? `Erreur ${res.status}`, ms: Date.now() - started };
    return { text: body.text, ms: Date.now() - started };
  } catch (e) {
    const timeout = e instanceof Error && e.name === "TimeoutError";
    return { error: timeout ? "Serveur trop lent" : "Serveur injoignable", ms: Date.now() - started };
  }
}
