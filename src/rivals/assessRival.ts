import type { NearbyRider, RiderCategory } from "./types";

export type RivalLevel = "stronger" | "similar" | "weaker" | "unknown";

export interface RivalFacts {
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

/**
 * Evalue un rival a partir de ses watts live, son cardio et son profil public (si connu).
 * Aucun nom personnel n'est envoye au modele : on reste anonyme cote serveur.
 */
export function assessRival(input: {
  rider: NearbyRider;
  myCpW: number;
  myWeightKg?: number;
}): RivalFacts {
  const { rider, myCpW, myWeightKg } = input;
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
    riderLabel: rider.gapS >= 0 ? "Coureur devant" : "Coureur derriere",
    gapS: Math.round(rider.gapS * 10) / 10,
    level,
    ...(rider.powerW !== undefined && { livePowerW: Math.round(rider.powerW) }),
    ...(rider.wkg !== undefined && { liveWkg: Math.round(rider.wkg * 100) / 100 }),
    ...(rider.hr !== undefined && { liveHr: Math.round(rider.hr) }),
    ...(effortPctFtp !== undefined && { effortPctFtp }),
    ...(rider.category && { category: rider.category }),
    ...(rider.racingScore !== undefined && { racingScore: Math.round(rider.racingScore) }),
    ...(rider.ftpWkg !== undefined && { ftpWkg: Math.round(rider.ftpWkg * 100) / 100 }),
    ...(rider.peak5mW !== undefined && { peak5mW: Math.round(rider.peak5mW) }),
    myCpW: Math.round(myCpW),
    ...(myCpWkg !== undefined && { myCpWkg }),
  };
}
