import type { Language } from "../coach/language";
import type { NearbyRider, RiderCategory } from "./types";

export type RivalLevel = "stronger" | "similar" | "weaker" | "unknown";

export interface RivalFacts {
  /** Anonymous label for the model ("Rider ahead"), never the rider's name. */
  riderLabel: string;
  gapS: number;
  level: RivalLevel;
  livePowerW?: number;
  liveWkg?: number;
  liveHr?: number;
  effortPctFtp?: number;
  category?: RiderCategory;
  racingScore?: number;
  ftpWkg?: number;
  peak5mW?: number;
  myCpW: number;
  myCpWkg?: number;
}

/** Anonymous label of a rider, from the side they are on. */
export function riderLabel(gapS: number, language: Language = "en"): string {
  if (language === "fr") return gapS >= 0 ? "Coureur devant" : "Coureur derrière";
  return gapS >= 0 ? "Rider ahead" : "Rider behind";
}

/**
 * Assesses a rival from their live power, heart rate and public profile (if known).
 * No personal name is sent to the model: the server only sees anonymous data.
 */
export function assessRival(input: {
  rider: NearbyRider;
  myCpW: number;
  myWeightKg?: number;
  language?: Language;
}): RivalFacts {
  const { rider, myCpW, myWeightKg, language } = input;
  const myCpWkg = myWeightKg && myWeightKg > 0 ? Math.round((myCpW / myWeightKg) * 100) / 100 : undefined;

  let level: RivalLevel = "unknown";
  if (rider.ftpWkg !== undefined && myCpWkg !== undefined) {
    const ratio = rider.ftpWkg / myCpWkg;
    level = ratio >= 1.08 ? "stronger" : ratio <= 0.92 ? "weaker" : "similar";
  } else if (rider.wkg !== undefined && myCpWkg !== undefined) {
    const ratio = rider.wkg / myCpWkg;
    level = ratio >= 1.15 ? "stronger" : ratio <= 0.85 ? "weaker" : "similar";
  } else if (rider.powerW !== undefined && myCpW > 0) {
    const ratio = rider.powerW / myCpW;
    level = ratio >= 1.12 ? "stronger" : ratio <= 0.88 ? "weaker" : "similar";
  }

  const effortPctFtp =
    rider.powerW !== undefined && rider.ftpW && rider.ftpW > 0
      ? Math.round((rider.powerW / rider.ftpW) * 100)
      : undefined;

  return {
    riderLabel: riderLabel(rider.gapS, language),
    gapS: Math.round(rider.gapS * 10) / 10,
    level,
    ...(rider.powerW !== undefined && { livePowerW: Math.round(rider.powerW) }),
    ...(rider.wkg !== undefined && { liveWkg: Math.round(rider.wkg * 100) / 100 }),
    ...(rider.hr !== undefined && { liveHr: Math.round(rider.hr) }),
    // Past the allow-list bound the public FTP is wrong: better no figure than a refused request.
    ...(effortPctFtp !== undefined && effortPctFtp <= 400 && { effortPctFtp }),
    ...(rider.category && { category: rider.category }),
    ...(rider.racingScore !== undefined && { racingScore: Math.round(rider.racingScore) }),
    ...(rider.ftpWkg !== undefined && { ftpWkg: Math.round(rider.ftpWkg * 100) / 100 }),
    ...(rider.peak5mW !== undefined && { peak5mW: Math.round(rider.peak5mW) }),
    myCpW: Math.round(myCpW),
    ...(myCpWkg !== undefined && { myCpWkg }),
  };
}
