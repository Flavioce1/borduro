import type { Language } from "./language";
import { zoneName } from "./live";
import { unitsInWords } from "./spoken";

/**
 * Words the facts the way the answer must say them: units in full, and durations rounded as people say them.
 * Small models copy the wording of the facts, so "70%" or "7 min 5 s" in the facts came back in the answers, whatever
 * the instructions said. Rounding here also keeps the arithmetic out of the model's hands.
 */

const ZONE_NAMES = [1, 2, 3, 4, 5, 6].map((zone) => zoneName(zone));
const HOURS = ["", " and a quarter", " and a half", " and three quarters"];

/** "45 seconds", "about a minute and a half", "about 7 minutes", "an hour and three quarters". */
export function sayDuration(totalS: number): string {
  if (totalS < 60) return totalS === 1 ? "1 second" : `${totalS} seconds`;
  const about = (roundedS: number, text: string) => (roundedS === totalS ? text : `about ${text}`);
  if (totalS === 60) return "a minute";
  if (totalS < 75) return "just over a minute";
  if (totalS < 105) return about(90, "a minute and a half");
  if (totalS < 300) {
    const halves = Math.round(totalS / 30);
    return about(halves * 30, `${Math.floor(halves / 2)}${halves % 2 ? " and a half" : ""} minutes`);
  }
  const minutes = Math.round(totalS / 60);
  if (minutes < 60) return about(minutes * 60, `${minutes} minutes`);
  // Quarters of an hour up to two hours, then half hours.
  const quarters = totalS < 7200 ? Math.round(totalS / 900) : Math.round(totalS / 1800) * 2;
  const hours = Math.floor(quarters / 4);
  const rest = HOURS[quarters % 4] ?? "";
  return about(quarters * 900, hours === 1 ? `an hour${rest}` : `${hours}${rest} hours`);
}

/**
 * The facts stay in English, but for a French answer the units are French: "70 percent" came back as "70 %". A zone
 * goes by its name, as the answer must call it.
 */
export function wordFacts(message: string, language: Language = "en"): string {
  const said = message
    .replace(/(about )?(\d+) min (\d+) s\b/g, (_match, about: string | undefined, min: string, s: string) => {
      const text = sayDuration(Number(min) * 60 + Number(s));
      return about && /^(?:\d|an? )/.test(text) ? `about ${text}` : text;
    })
    .replace(new RegExp(String.raw`\bzone \d \(?(${ZONE_NAMES.join("|")})\)?`, "g"), "the $1 zone")
    // Written "critical power", it came back as "CP"; riders say threshold.
    .replace(/\bcritical power\b/gi, (match) => (match.startsWith("C") ? "Threshold power" : "threshold power"))
    .replace(/\b(\d+) (min|s) best\b/g, (_match, n: string, unit: string) => `${n}-${unit === "min" ? "minute" : "second"} best`);
  return unitsInWords(said, language);
}
