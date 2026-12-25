import { featuresAhead, type FeatureAhead } from "../race/ahead";
import type { CourseProfile } from "../race/course";
import { finishClock, type FinishClock, type RoadModel } from "../race/timeToFinish";

/**
 * "What's ahead?": the climbs and descents of the road ahead, from the course profile, and the next climb for the
 * context of every other question. The code reads the profile; the model only says what matters.
 */

/** What the app knows of the course while riding it. */
export interface CourseContext {
  profile: CourseProfile;
  /** Road model for times on the course; absent without the rider's weight or before the ride is calibrated. */
  road?: RoadModel;
  /** The rider's position in ride metres (the distance in the game's activity file, lead-in included). */
  positionM: number;
  /** The game stopped logging positions: positionM moves on at the recent speed. */
  estimated?: boolean;
}

/** How far ahead the coach looks in a ride, or in a race whose finish is further. */
export const AHEAD_M = 10_000;
/** Read far enough to hold the longest climbs whole: the length said is never cut short by the reading distance. */
export const CLIMB_READ_M = 30_000;
/** At most this many climbs and descents are sent. */
export const MAX_FEATURES = 3;

export interface AheadFeatureFacts {
  kind: "climb" | "descent";
  /** Distance to its start (0 when the rider is on it), its length, both in km, and its average grade in percent. */
  inKm: number;
  lengthKm: number;
  gradePct: number;
  /** Seconds to ride it at the current effort, when the ride is calibrated. */
  estS?: number;
}

export interface AheadFacts {
  /** How far ahead the profile was read, km: to the finish, AHEAD_M, or where the known road ends. */
  withinKm: number;
  features: AheadFeatureFacts[];
  /** Race: distance to the finish, when it lies within withinKm. */
  finishInKm?: number;
  /** Power the times are estimated at (the current effort), W. */
  powerW?: number;
}

/** Usable for advice: a profile whose passes agree. */
export const trusted = (c: CourseContext | undefined): c is CourseContext => c !== undefined && c.profile.confidence !== "low";

const km1 = (m: number) => Math.round(m / 100) / 10;

function toFacts(f: FeatureAhead, timed = true): AheadFeatureFacts {
  return {
    kind: f.kind,
    inKm: km1(f.inM),
    lengthKm: Math.max(0.1, km1(f.lengthM)),
    gradePct: Math.round(f.gradePct * 10) / 10,
    ...(timed && f.estS !== undefined && { estS: Math.round(f.estS) }),
  };
}

/** The climbs and descents that start within AHEAD_M, each to its own end. */
function startingAhead(c: CourseContext, options: Parameters<typeof featuresAhead>[3] = {}): ReturnType<typeof featuresAhead> {
  const { features, knownToM } = featuresAhead(c.profile, c.positionM, CLIMB_READ_M, options);
  return { features: features.filter((f) => f.inM <= AHEAD_M), knownToM: Math.min(knownToM, c.positionM + AHEAD_M) };
}

/**
 * Facts for "what's ahead?", or undefined when nothing ahead is known. `easy`: the rider is at a stop or coasting. Nobody
 * climbs like that, so a climb then gets no time; a descent keeps its own.
 */
export function buildAheadFacts(c: CourseContext, options: { finishM?: number; powerW?: number; easy?: boolean }): AheadFacts | undefined {
  const { features, knownToM } = startingAhead(c, {
    ...(options.finishM !== undefined && { untilM: options.finishM }),
    ...(options.powerW !== undefined && c.road && { powerW: options.powerW, road: c.road }),
  });
  const withinM = knownToM - c.positionM;
  if (withinM < 200) return undefined;
  const finishInM = options.finishM !== undefined ? options.finishM - c.positionM : undefined;
  const sent = features.slice(0, MAX_FEATURES).map((f) => toFacts(f, !options.easy || f.kind === "descent"));
  const withEstimates = sent.some((f) => f.estS !== undefined);
  return {
    withinKm: km1(withinM),
    features: sent,
    ...(finishInM !== undefined && finishInM >= 0 && finishInM <= withinM + 1 && { finishInKm: km1(finishInM) }),
    ...(withEstimates && options.powerW !== undefined && { powerW: Math.round(options.powerW) }),
  };
}

/** True when the known road stops on the climb that comes first: the length given is only what is known of it. */
export function climbGoesOn(c: CourseContext, finishM?: number): boolean {
  const first = startingAhead(c, finishM !== undefined ? { untilM: finishM } : {}).features[0];
  return first?.kind === "climb" && first.cut === true;
}

/** The time to the top of the climb underway, or of the next one, as a function of the power held; none when its top is unknown. */
export function topClock(c: CourseContext): FinishClock | undefined {
  const climb = startingAhead(c).features.find((f) => f.kind === "climb");
  return climb && !climb.cut ? finishClock(c.profile, c.positionM, climb.endM, c.road) : undefined;
}

/** The next climb within AHEAD_M (or before the finish), for the context of any question; none when its top is unknown. */
export function nextClimb(c: CourseContext, finishM?: number): AheadFeatureFacts | undefined {
  const { features } = startingAhead(c, finishM !== undefined ? { untilM: finishM } : {});
  const climb = features.find((f) => f.kind === "climb");
  return climb && !climb.cut ? toFacts(climb) : undefined;
}
