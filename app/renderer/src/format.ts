import { hoursAndMinutes } from "../../../src/duration";
import { locale, type Language } from "../../shared/i18n";

/** Formatter for the current language, built once per language. */
function cached<T>(build: (locale: string) => T): () => T {
  const byLocale = new Map<string, T>();
  return () => {
    const key = locale();
    let value = byLocale.get(key);
    if (value === undefined) byLocale.set(key, (value = build(key)));
    return value;
  };
}
const km1 = cached((l) => new Intl.NumberFormat(l, { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
// "negative": a reserve just under zero reads 0, not -0.
const int = cached((l) => new Intl.NumberFormat(l, { maximumFractionDigits: 0, signDisplay: "negative" }));

/** 12400 m -> "12.4" (English) or "12,4" (French) */
export const fmtKm = (m: number) => km1().format(m / 1000);
/** A number with as many decimals as the game shows: 19.7 or 8.45. */
export const fmtFixed = (n: number, decimals: number) =>
  new Intl.NumberFormat(locale(), { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(n);
/** 1245.6 -> "1,246" (English) or "1 246" (French) */
export const fmtInt = (n: number) => int().format(n);
/** 3.25 -> "3.3" (English) or "3,3" (French) */
export const fmtDecimal = (n: number) => km1().format(n);
/** 8.2 -> "8 s"; 75 -> "1 min 15 s"; 14850 -> "4 h 7 min" */
export function fmtDuration(s: number): string {
  const total = Math.round(s);
  if (total >= 3600) return hoursAndMinutes(total);
  const m = Math.floor(total / 60);
  const r = total % 60;
  return m > 0 ? `${m} min ${r} s` : `${r} s`;
}
/** Length of an effort: 300 -> "5 min"; 15 -> "15 s". */
export const fmtWindow = (windowS: number) => (windowS % 60 === 0 ? `${windowS / 60} min` : fmtDuration(windowS));
/** A number in a field the rider can change: "72.5" (English) or "72,5" (French), without thousands separator. */
export const fmtField = (n: number, language?: Language) => n.toLocaleString(locale(language), { useGrouping: false });
/** Accepts "42,5" as well as "42.5". Returns undefined unless the text is a positive number. */
export function parsePositive(text: string): number | undefined {
  const n = Number(text.trim().replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}
export const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

export function fmtClock(seconds: number): string {
  const time = Math.floor(seconds);
  const hours = Math.floor(time / 3600);
  const minutes = Math.floor((time % 3600) / 60);
  const secs = String(time % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${secs}` : `${minutes}:${secs}`;
}
