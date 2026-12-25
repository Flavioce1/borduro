import { altitudeAt, type CourseProfile } from "./course";

/**
 * The road of a finished race or ride, as its journal keeps it: how far the rider went, on which route, and the
 * relief they rode. Kept on this computer with the race; the image to share is drawn from it.
 */
export interface RiddenRoad {
  distanceM: number;
  /** Time (s) that distance took, when the ride began before its power was read: the summary only covers what was measured. */
  timeS?: number;
  /** Route name, when the game's log gives it. */
  route?: string;
  /** Altitude (m) at evenly spaced points from the start to `distanceM`; null where the road is not known. */
  altM?: (number | null)[];
}

/** Where the race started and got to on a known course, in ride metres. */
export interface RiddenStretch {
  distanceM: number;
  /** When the rider set off (ms), if the distance counts from the start of the game ride. */
  sinceMs?: number;
  route?: string;
  /** How much of that distance (m) was on the route, when the rider then took another one. */
  onRouteM?: number;
  profile?: CourseProfile;
  fromM?: number;
  toM?: number;
}

export const RELIEF_POINTS = 161;
/** A relief with less known road than this is left out, and so is a route left earlier than this. */
const MIN_KNOWN_SHARE = 0.6;
/** A race can come back from a backup file written by anyone: longer names and larger numbers are damage. */
const MAX_NAME_LENGTH = 200;
const MAX_M = 1e7;
const MAX_S = 1e6;

export function riddenRoad({ distanceM, route, onRouteM = distanceM, profile, fromM, toM }: RiddenStretch): RiddenRoad {
  if (onRouteM < MIN_KNOWN_SHARE * distanceM) return { distanceM: Math.round(distanceM) };
  const road: RiddenRoad = { distanceM: Math.round(distanceM), ...(route && { route: route.slice(0, MAX_NAME_LENGTH) }) };
  // A profile whose passes disagree is not drawn.
  if (!profile || profile.confidence === "low" || fromM === undefined || toM === undefined || !(toM > fromM)) return road;
  const altM = Array.from({ length: RELIEF_POINTS }, (_, i) => {
    const doneM = (i / (RELIEF_POINTS - 1)) * (toM - fromM);
    const alt = doneM <= onRouteM ? altitudeAt(profile, fromM + doneM) : undefined;
    return alt === undefined ? null : Math.round(alt * 10) / 10;
  });
  const known = altM.filter((alt) => alt !== null).length;
  return known >= MIN_KNOWN_SHARE * RELIEF_POINTS ? { ...road, altM } : road;
}

/**
 * The road of a race whose finish is reached, completed by what the game's file says after the line: it follows the
 * rider by up to 40 s, so the end of a road never ridden before is only known then. Once it is, nothing changes any
 * more: where the rider goes next is not the race.
 */
export function completeStretch(held: RiddenStretch, now: RiddenStretch | undefined): RiddenStretch {
  if (!held.profile || held.toM === undefined || altitudeAt(held.profile, held.toM) !== undefined) return held;
  if (!now?.profile || now.route !== held.route || now.fromM !== held.fromM) return held;
  return { ...held, profile: now.profile };
}

const isMetres = (value: unknown): value is number => typeof value === "number" && Math.abs(value) <= MAX_M;

/** Checks a road read from disk: a damaged one is left out and the rest of the race stays readable. */
export function isRiddenRoad(value: unknown): value is RiddenRoad {
  if (typeof value !== "object" || value === null) return false;
  const { distanceM, timeS, route, altM } = value as Record<string, unknown>;
  return isMetres(distanceM) && distanceM >= 0 &&
    (timeS === undefined || (typeof timeS === "number" && timeS >= 0 && timeS <= MAX_S)) &&
    (route === undefined || (typeof route === "string" && route.length <= MAX_NAME_LENGTH)) &&
    (altM === undefined || (Array.isArray(altM) && altM.length > 1 && altM.length <= 1000 && altM.every((v) => v === null || isMetres(v))));
}
