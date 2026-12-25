/** No-break spaces: thin before ; ! ? and %, full before a colon, inside « » and between a figure and its unit. */
const THIN = "\u202F";
const FULL = "\u00A0";

/** Symbols only: a unit in full ("80 watts") may start a line. "s" is a second, unless it starts "s’est". */
const UNIT = String.raw`(?:W/kg|W|km/h|km|kg|kJ|m/s|m|min|s|h|j|bpm|tr/min|Mo|Go)(?![\p{L}\p{N}’'])`;
const FIGURE_AND_UNIT = new RegExp(String.raw`([\p{N}}]) (?=${UNIT})`, "gu");

/**
 * French typography: "80 W ?" keeps its unit and its question mark on the same line. The sources can be written with
 * ordinary spaces, which are the ones a keyboard gives; {placeholders} count as figures.
 */
export function frenchSpaces(text: string): string {
  return text
    .replace(/[ \u00A0](?=[;!?%])/g, THIN)
    .replace(/ (?=[:»])|(?<=«) /g, FULL)
    .replace(FIGURE_AND_UNIT, `$1${FULL}`);
}
