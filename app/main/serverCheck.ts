/** Verifie que le serveur repond et reconnait le jeton d'abonne. */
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
          detail = ` (${data.remainingThisHour}/${data.perHour} questions restantes cette heure)`;
        }
      } catch {
        // Ancien serveur sans details
      }
      return { ok: true, message: `Serveur joignable, abonnement reconnu${detail}.` };
    }
    if (res.status === 401) return { ok: false, message: "Serveur joignable, mais jeton d'abonné refusé." };
    if (res.status === 402) return { ok: false, message: "Abonnement inactif ou paiement en attente." };
    return { ok: false, message: `Le serveur répond avec l'erreur ${res.status}.` };
  } catch {
    return { ok: false, message: "Serveur injoignable. Est-il lancé (npm run server) ?" };
  }
}
