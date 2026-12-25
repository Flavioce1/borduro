import { FR_COACH } from "./fr/coach";
import { FR_DATA } from "./fr/data";
import { FR_MAIN } from "./fr/main";
import { FR_RACE } from "./fr/race";
import { FR_SCREENS } from "./fr/screens";
import { FR_SHARE } from "./fr/share";
import { FR_SETUP } from "./fr/setup";
import { FR_STRAVA } from "./fr/strava";
import { frenchSpaces } from "./typography";

/**
 * French translations, keyed by the English source text (see ./index.ts).
 * Split by area so each file stays readable; a key shared by two areas must have the same translation. They are
 * written with ordinary spaces: the no-break ones are added here.
 */
export const FR_PARTS = { FR_COACH, FR_DATA, FR_MAIN, FR_RACE, FR_SCREENS, FR_SETUP, FR_SHARE, FR_STRAVA } as const;

export const FR: Readonly<Record<string, string>> = Object.fromEntries(
  Object.values(FR_PARTS).flatMap((part) => Object.entries(part).map(([en, fr]) => [en, frenchSpaces(fr)])),
);
