import { boundedBalance } from "../coach/live";
import type { NearbyRider, RiderCategory } from "./types";

export interface PelotonFormFacts {
  nearbyCount: number;
  aheadCount: number;
  inGroupCount: number;
  behindCount: number;
  strongestGapS?: number;
  strongestPowerW?: number;
  strongestWkg?: number;
  strongestCategory?: RiderCategory;
  strongestEffortPct?: number;
  fatiguedCount: number;
  avgGroupPowerW?: number;
  avgGroupWkg?: number;
  myCpW: number;
  myCpWkg?: number;
  balancePercent: number;
}

/**
 * Assesses the overall form of the riders around you (pure computation in code).
 * No personal name is sent to the server: only aggregated performance indicators.
 */
export function assessPelotonForm(input: {
  nearby: readonly NearbyRider[];
  myCpW: number;
  myWeightKg?: number;
  balancePercent: number;
}): PelotonFormFacts {
  const { nearby, myCpW, myWeightKg, balancePercent } = input;
  const myCpWkg = myWeightKg && myWeightKg > 0 ? Math.round((myCpW / myWeightKg) * 100) / 100 : undefined;

  const ahead = nearby.filter((r) => r.gapS > 1.5);
  const inGroup = nearby.filter((r) => Math.abs(r.gapS) <= 1.5);
  const behind = nearby.filter((r) => r.gapS < -1.5);

  const strengthScore = (r: NearbyRider) =>
    (r.ftpWkg ?? r.wkg ?? (r.powerW ? r.powerW / 72 : 0)) * 100 + (r.racingScore ?? 0) * 0.1;
  const strongest = [...nearby].sort((a, b) => strengthScore(b) - strengthScore(a))[0];

  const strongestEffortPct =
    strongest?.powerW !== undefined && strongest.ftpW && strongest.ftpW > 0
      ? Math.round((strongest.powerW / strongest.ftpW) * 100)
      : undefined;

  // Simple fatigue indicator: very high heart rate (> 175 bpm) or effort >= 108% FTP
  const fatiguedCount = nearby.filter((r) => {
    const highHr = r.hr !== undefined && r.hr >= 176;
    const overFtp = r.powerW !== undefined && r.ftpW !== undefined && r.ftpW > 0 && r.powerW / r.ftpW >= 1.08;
    return highHr || overFtp;
  }).length;

  const groupPool = inGroup.length > 0 ? inGroup : nearby;
  const powers = groupPool.map((r) => r.powerW).filter((v): v is number => v !== undefined);
  const wkgs = groupPool.map((r) => r.wkg).filter((v): v is number => v !== undefined);

  return {
    nearbyCount: nearby.length,
    aheadCount: ahead.length,
    inGroupCount: inGroup.length,
    behindCount: behind.length,
    ...(strongest && {
      strongestGapS: Math.round(strongest.gapS * 10) / 10,
      ...(strongest.powerW !== undefined && { strongestPowerW: Math.round(strongest.powerW) }),
      ...(strongest.wkg !== undefined && { strongestWkg: Math.round(strongest.wkg * 100) / 100 }),
      ...(strongest.category && { strongestCategory: strongest.category }),
      // Same rule as for one rival: past the allow-list bound the public FTP is wrong.
      ...(strongestEffortPct !== undefined && strongestEffortPct <= 400 && { strongestEffortPct }),
    }),
    fatiguedCount,
    ...(powers.length > 0 && { avgGroupPowerW: Math.round(powers.reduce((a, b) => a + b, 0) / powers.length) }),
    ...(wkgs.length > 0 && {
      avgGroupWkg: Math.round((wkgs.reduce((a, b) => a + b, 0) / wkgs.length) * 100) / 100,
    }),
    myCpW: Math.round(myCpW),
    ...(myCpWkg !== undefined && { myCpWkg }),
    balancePercent: boundedBalance(balancePercent),
  };
}
