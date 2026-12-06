/**
 * Converts an ISO 3166-1 country code (numeric as used by Zwift/Sauce, e.g. 250, or alpha-2 "FR")
 * to an ISO alpha-2 code and an emoji flag.
 */
const NUMERIC_TO_ALPHA2: Record<number, string> = {
  36: "AU",
  40: "AT",
  56: "BE",
  76: "BR",
  124: "CA",
  152: "CL",
  156: "CN",
  170: "CO",
  203: "CZ",
  208: "DK",
  246: "FI",
  250: "FR",
  276: "DE",
  300: "GR",
  348: "HU",
  356: "IN",
  372: "IE",
  376: "IL",
  380: "IT",
  392: "JP",
  410: "KR",
  442: "LU",
  484: "MX",
  528: "NL",
  554: "NZ",
  578: "NO",
  616: "PL",
  620: "PT",
  642: "RO",
  710: "ZA",
  724: "ES",
  752: "SE",
  756: "CH",
  792: "TR",
  804: "UA",
  826: "GB",
  840: "US",
};

export function countryAlpha2(code: number | string | undefined): string | undefined {
  if (typeof code === "number" && Number.isFinite(code)) {
    return NUMERIC_TO_ALPHA2[Math.trunc(code)];
  }
  if (typeof code === "string") {
    const trimmed = code.trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(trimmed)) return trimmed;
    const asNum = Number(trimmed);
    if (Number.isFinite(asNum)) return NUMERIC_TO_ALPHA2[Math.trunc(asNum)];
  }
  return undefined;
}

export function countryFlag(alpha2: string | undefined): string {
  if (!alpha2 || !/^[A-Z]{2}$/.test(alpha2)) return "";
  const base = 0x1f1e6 - 65;
  return String.fromCodePoint(base + alpha2.charCodeAt(0), base + alpha2.charCodeAt(1));
}
