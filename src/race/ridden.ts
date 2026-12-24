import { altitudeAt, type CourseProfile } from "./course";

/**
 * The road of a finished race or ride, as its journal keeps it: how far the rider went, on which route, and the
 * relief they rode. Kept on this computer with the race; the image to share is drawn from it.
 */
export interface RiddenRoad {
  distanceM: number;
  /** Route name, when the game's log gives it. */
  route?: string;
  /** Altitude (m) at evenly spaced points from the start to `distanceM`; null where the road is not known. */
  altM?: (number | null)[];
}

/** Where the race started and got to on a known course, in ride metres. */
export interface RiddenStretch {
  distanceM: number;
  route?: string;
  profile?: CourseProfile;
  fromM?: number;
  toM?: number;
}

export const RELIEF_POINTS = 161;
/** A relief with more unknown road than this is left out. */
const MIN_KNOWN_SHARE = 0.6;

export function riddenRoad({ distanceM, route, profile, fromM, toM }: RiddenStretch): RiddenRoad {
  const road: RiddenRoad = { distanceM: Math.round(distanceM), ...(route && { route }) };
  // A profile whose passes disagree is not drawn.
  if (!profile || profile.confidence === "low" || fromM === undefined || toM === undefined || !(toM > fromM)) return road;
  const altM = Array.from({ length: RELIEF_POINTS }, (_, i) => {
    const alt = altitudeAt(profile, fromM + (i / (RELIEF_POINTS - 1)) * (toM - fromM));
    return alt === undefined ? null : Math.round(alt * 10) / 10;
  });
  const known = altM.filter((alt) => alt !== null).length;
  return known >= MIN_KNOWN_SHARE * RELIEF_POINTS ? { ...road, altM } : road;
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Checks a road read from disk: a damaged one is left out and the rest of the race stays readable. */
export function isRiddenRoad(value: unknown): value is RiddenRoad {
  if (typeof value !== "object" || value === null) return false;
  const { distanceM, route, altM } = value as Record<string, unknown>;
  return isNumber(distanceM) && distanceM >= 0 &&
    (route === undefined || typeof route === "string") &&
    (altM === undefined || (Array.isArray(altM) && altM.length > 1 && altM.length <= 1000 && altM.every((v) => v === null || isNumber(v))));
}
