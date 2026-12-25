import { featuresAhead } from "./ahead";
import { altitudeAt, END_MARGIN_M, STEP_M, type CourseProfile } from "./course";

/**
 * The course in one line before the start: its distance, how many climbs, and whether the finish rises.
 * Computed from the profile only; the start screen words it ("31 km · 2 climbs · the finish rises 1.4 km at 4%").
 */
export interface CourseBrief {
  /** Distance described, km (one decimal): the race distance, or one lap with its lead-in in a ride. */
  km: number;
  climbs: number;
  /** The last climb ends at the finish (within 300 m). */
  finishClimb?: { lengthKm: number; gradePct: number };
  /** Distance whose profile is known from the start, km; less than `km` when the end of the course is unknown. */
  knownKm: number;
}

const FINISH_MARGIN_M = 300;
const round1 = (v: number) => Math.round(v * 10) / 10;

/** The brief from the start of the ride to `toM` (ride metres), or undefined when the profile is not trusted. */
export function courseBrief(course: CourseProfile, toM: number): CourseBrief | undefined {
  if (course.confidence === "low" || !(toM > 0)) return undefined;
  // A ride file starts a few metres in: the first known point within 200 m stands for the start.
  let startM = 0;
  while (startM < 200 && altitudeAt(course, startM) === undefined) startM += STEP_M;
  const { features, knownToM } = featuresAhead(course, startM, toM - startM, { untilM: toM });
  // Nothing known from the start (an unknown lead-in): the line would describe a course the rider has not seen.
  if (knownToM < Math.min(toM, 1000)) return undefined;
  const climbs = features.filter((f) => f.kind === "climb");
  const last = climbs[climbs.length - 1];
  const finish = knownToM >= toM - END_MARGIN_M && last && last.endM >= toM - FINISH_MARGIN_M ? last : undefined;
  return {
    km: round1(toM / 1000),
    climbs: climbs.length,
    ...(finish && { finishClimb: { lengthKm: round1(finish.lengthM / 1000), gradePct: round1(finish.gradePct) } }),
    knownKm: round1(knownToM / 1000),
  };
}

/** What the brief describes in a ride, which has no finish: one lap and its lead-in. */
export const rideBriefEndM = (course: CourseProfile): number => course.route.leadinM + course.route.routeM;
