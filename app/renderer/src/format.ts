const km1 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const int = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** 12400 m -> "12.4" */
export const fmtKm = (m: number) => km1.format(m / 1000);
/** 1245.6 -> "1,246" (thousands separator) */
export const fmtInt = (n: number) => int.format(n);
/** 8.2 -> "8 s"; 75 -> "1 min 15 s" */
export function fmtDuration(s: number): string {
  const total = Math.round(s);
  const m = Math.floor(total / 60);
  const r = total % 60;
  return m > 0 ? `${m} min ${r} s` : `${r} s`;
}
/** Accepts "42,5" as well as "42.5". Returns undefined unless the text is a positive number. */
export function parsePositive(text: string): number | undefined {
  const n = Number(text.trim().replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}
export const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

export function fmtClock(seconds: number): string {
  const time = Math.floor(seconds);
  const hours = Math.floor(time / 3600);
  const minutes = Math.floor((time % 3600) / 60);
  const secs = String(time % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${secs}` : `${minutes}:${secs}`;
}
