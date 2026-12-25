import type { CriticalPowerModel } from "../engine/criticalPower";
import { assessAttack } from "../engine/assessAttack";
import type { ShortBests } from "../engine/shortEfforts";
import { boundedBalance } from "../coach/live";

export type BridgeVerdict = "bridge" | "wait" | "stay";

export interface BridgeFacts {
  verdict: BridgeVerdict;
  gapS: number;
  groupSize: number;
  groupAheadPowerW?: number;
  bridgePowerW: number;
  bridgeSeconds: number;
  balancePercent: number;
  afterBridgeBalancePercent: number;
  remainingS?: number;
  hr?: number;
  profileLikelyLow: boolean;
}

/** The finish comes about when the gap would be closed, or before: there is no better moment left to wait for. */
export const noRoadLeft = (f: Pick<BridgeFacts, "bridgeSeconds" | "remainingS">) => f.remainingS !== undefined && f.remainingS < f.bridgeSeconds * 1.2;

/**
 * Answers "should I stay here or bridge?" with numbers, deterministically.
 * Estimates the power and duration needed to close the gap without blowing up before reaching the wheels.
 */
export function assessBridge(input: {
  model: CriticalPowerModel;
  balanceJ: number;
  currentPowerW: number;
  speedKmh?: number;
  gapS: number;
  groupSize: number;
  groupAheadPowerW?: number;
  groupAheadSpeedKmh?: number;
  remainingS?: number;
  hr?: number;
  /** The rider's best short efforts: a bridge is as short as the attacks they limit. */
  bests?: ShortBests;
}): BridgeFacts {
  const { model, balanceJ, currentPowerW, gapS, groupSize, groupAheadPowerW, remainingS, hr, bests } = input;
  if (!(gapS > 0)) throw new Error("The gap to the group ahead must be positive.");

  const baseSpeedKmh = Math.max(20, input.groupAheadSpeedKmh ?? input.speedKmh ?? 38);
  // To close the gap alone, you need to ride ~3 to 5 km/h faster than the group ahead.
  const closingDeltaKmh = Math.min(5.5, Math.max(3, gapS * 0.4));
  const bridgeSeconds = Math.max(10, Math.round((gapS * baseSpeedKmh) / closingDeltaKmh));

  // Bridging power: pace of the group ahead (or current pace) + aero surcharge to close the gap.
  const referencePower = Math.max(currentPowerW, groupAheadPowerW ?? currentPowerW);
  const aeroSurgeW = Math.round(closingDeltaKmh * 18 + 20);
  const bridgePowerW = Math.round(referencePower + aeroSurgeW);

  const check = assessAttack({
    model,
    balanceJ,
    targetPower: bridgePowerW,
    remainingS: bridgeSeconds,
    bests,
  });

  const costJ = Math.max(0, bridgePowerW - model.cp) * bridgeSeconds;
  const afterBridgeJ = balanceJ - costJ;
  const balancePercent = boundedBalance((balanceJ / model.wPrime) * 100);
  // Same floor as the allow-list: a hopeless bridge must still get an answer, not a refused request.
  const afterBridgeBalancePercent = boundedBalance((afterBridgeJ / model.wPrime) * 100);

  const time = { bridgeSeconds, ...(remainingS !== undefined && remainingS > 0 && { remainingS: Math.round(remainingS) }) };

  let verdict: BridgeVerdict;
  if (!check.holdsToFinish || afterBridgeBalancePercent < 10 || noRoadLeft(time)) {
    verdict = "stay";
  } else if (gapS > 15 || afterBridgeBalancePercent < 25) {
    verdict = "wait";
  } else {
    verdict = "bridge";
  }

  return {
    verdict,
    gapS: Math.round(gapS * 10) / 10,
    groupSize,
    ...(groupAheadPowerW !== undefined && { groupAheadPowerW: Math.round(groupAheadPowerW) }),
    bridgePowerW,
    ...time,
    balancePercent,
    afterBridgeBalancePercent,
    ...(hr !== undefined && { hr: Math.round(hr) }),
    profileLikelyLow: balanceJ < 0,
  };
}
