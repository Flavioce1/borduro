/** Verifie que le serveur repond et reconnait le jeton d'abonne. */
export async function checkServer(serverUrl: string, token: string): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(`${serverUrl}/v1/me`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) return { ok: true, message: "Serveur joignable, abonnement reconnu." };
    if (res.status === 401) return { ok: false, message: "Serveur joignable, mais jeton d'abonné refusé." };
    return { ok: false, message: `Le serveur répond avec l'erreur ${res.status}.` };
  } catch {
    return { ok: false, message: "Serveur injoignable. Est-il lancé (npm run server) ?" };
  }
}
