import type { RaceTrace } from "../../../../src/live/trace";
import { isReplaySource, type RaceJournal } from "../../../shared/api";
import { locale, t } from "../../../shared/i18n";
import { fmtClock, fmtDecimal, fmtInt, fmtKm } from "../format";

/**
 * What the image of a race says, before it is drawn. It is built field by field from the journal: the coach's advice,
 * the questions, the name of the game and other riders never get in. Body figures appear only when asked for.
 */

/** Everything personal, hidden until the rider turns it on. */
export interface ShareOptions {
  heartRate: boolean;
  wattsPerKg: boolean;
  weight: boolean;
}

export const NOTHING_PERSONAL: ShareOptions = { heartRate: false, wattsPerKg: false, weight: false };

export interface Figure {
  label: string;
  value: string;
  unit?: string;
}

export type Series = readonly (number | null)[];

export interface RaceImage {
  kind: string;
  date: string;
  title: string;
  figures: Figure[];
  /** The figures the rider chose to add. */
  personal: Figure[];
  /** Altitude (m) at evenly spaced points of the road ridden. */
  relief?: { altM: Series; start: string; end: string; highest: string };
  power?: { watts: Series; startS: number; endS: number };
}

/** Points of the power curve on the image; more would blur into a band. */
const POWER_POINTS = 240;

/** The average power by wider steps; a step where nothing was read stays a hole. */
export function coarser(series: Series, maxPoints = POWER_POINTS): { values: (number | null)[]; every: number } {
  const every = Math.max(1, Math.ceil(series.length / maxPoints));
  const values: (number | null)[] = [];
  for (let i = 0; i < series.length; i += every) {
    const known = series.slice(i, i + every).filter((v) => v !== null);
    values.push(known.length > 0 ? known.reduce((sum, v) => sum + v, 0) / known.length : null);
  }
  return { values, every };
}

export function averageHr(trace: RaceTrace | undefined): number | undefined {
  const known = trace?.hr.filter((v) => v !== null) ?? [];
  return known.length > 0 ? known.reduce((sum, v) => sum + v, 0) / known.length : undefined;
}

function distanceFigure(race: RaceJournal): Figure | undefined {
  if (race.road && race.road.distanceM > 0) return { label: t("Distance"), value: fmtKm(race.road.distanceM), unit: "km" };
  // Older journals only know the distance aimed for. Without a game, nothing says that it was ridden.
  if (race.raceDistanceM > 0 && !race.interrupted && !race.sensorsOnly) return { label: t("Race distance"), value: fmtKm(race.raceDistanceM), unit: "km" };
  return undefined;
}

/** Outside Zwift, the power may never have come: no time was measured, and nothing is known of the reserve. */
export const neverMeasured = (race: RaceJournal) => (race.game !== undefined || race.sensorsOnly === true) && race.summary.durationS === 0;

export function raceImage(race: RaceJournal, options: ShareOptions, weightKg?: number): RaceImage {
  const { avgPower, durationS } = race.summary;
  const { road, trace } = race;
  const ride = race.mode === "ride";
  const distance = distanceFigure(race);
  const hr = averageHr(trace);

  const figures: Figure[] = [
    ...(distance ? [distance] : []),
    ...(neverMeasured(race) ? [] : [{ label: t("Time ridden"), value: fmtClock(road?.timeS ?? durationS) }]),
    ...(avgPower !== undefined ? [{ label: t("Average power"), value: fmtInt(avgPower), unit: "W" }] : []),
  ];
  const personal: Figure[] = [
    ...(options.heartRate && hr !== undefined ? [{ label: t("Average heart rate"), value: fmtInt(hr), unit: "bpm" }] : []),
    ...(options.wattsPerKg && weightKg && avgPower !== undefined ? [{ label: t("Watts per kilo"), value: fmtDecimal(avgPower / weightKg), unit: "W/kg" }] : []),
    ...(options.weight && weightKg ? [{ label: t("Weight"), value: fmtWeight(weightKg), unit: "kg" }] : []),
  ];

  const altitudes = road?.altM?.filter((v) => v !== null) ?? [];
  const watts = trace && trace.power.length > 1 ? coarser(trace.power) : undefined;
  return {
    kind: isReplaySource(race.source) ? t("Demo") : ride ? t("Ride") : t("Race"),
    date: new Date(race.date).toLocaleDateString(locale(), { dateStyle: "long" }),
    title: road?.route?.trim() || (ride ? t("Indoor ride") : t("Indoor race")),
    figures,
    personal,
    ...(road?.altM && altitudes.length > 1 && {
      relief: { altM: road.altM, start: "0", end: `${fmtKm(road.distanceM)} km`, highest: t("Highest point {m} m", { m: fmtInt(Math.max(...altitudes)) }) },
    }),
    ...(trace && watts && { power: { watts: watts.values, startS: trace.startS, endS: trace.startS + watts.values.length * watts.every * trace.stepS } }),
  };
}

export const fmtWeight = (kg: number) => (Number.isInteger(kg) ? fmtInt(kg) : fmtDecimal(kg));

/** The image in words, for a screen reader. */
export const describeImage = (image: RaceImage) =>
  [image.title, `${image.kind}, ${image.date}`, ...[...image.figures, ...image.personal].map((f) => `${f.label} ${f.value}${f.unit ? ` ${f.unit}` : ""}`)].join(". ");

/** "borduro-2026-12-20", on the rider's own calendar. */
export function imageName(race: RaceJournal): string {
  const d = new Date(race.date);
  const two = (n: number) => String(n).padStart(2, "0");
  return `borduro-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
