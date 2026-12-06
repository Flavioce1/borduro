const km1 = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const int = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });

/** 12 400 m -> "12,4" */
export const fmtKm = (m: number) => km1.format(m / 1000);
/** 1245.6 -> "1 246" (espace fine insecable des milliers, a la francaise) */
export const fmtInt = (n: number) => int.format(n);
/** 8.2 -> "8 s" ; 75 -> "1 min 15 s" */
export function fmtDuration(s: number): string {
  const total = Math.round(s);
  const m = Math.floor(total / 60);
  const r = total % 60;
  return m > 0 ? `${m} min ${r} s` : `${r} s`;
}
/** Accepte "42,5" comme "42.5". Renvoie undefined si ce n'est pas un nombre positif. */
export function parsePositive(text: string): number | undefined {
  const n = Number(text.trim().replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}
export const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function fmtClock(seconds: number): string {
  const time = Math.floor(seconds);
  const hours = Math.floor(time / 3600);
  const minutes = Math.floor((time % 3600) / 60);
  const secs = String(time % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${secs}` : `${minutes}:${secs}`;
}
