import type { CriticalPowerModel } from "../engine/criticalPower";
import { assessAttack } from "../engine/assessAttack";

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

/**
 * Evalue "je reste ici ou je saute ?" de facon chiffree et deterministe.
 * Estime la puissance et la duree pour boucher l'ecart sans se cramer avant d'arriver dans les roues.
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
}): BridgeFacts {
  const { model, balanceJ, currentPowerW, gapS, groupSize, groupAheadPowerW, remainingS, hr } = input;
  if (!(gapS > 0)) throw new Error("L'ecart avec le groupe devant doit etre positif.");

  const baseSpeedKmh = Math.max(20, input.groupAheadSpeedKmh ?? input.speedKmh ?? 38);
  // Pour combler l'ecart seul, il faut rouler ~3 a 5 km/h plus vite que le groupe devant.
  const closingDeltaKmh = Math.min(5.5, Math.max(3, gapS * 0.4));
  const bridgeSeconds = Math.max(10, Math.round((gapS * baseSpeedKmh) / closingDeltaKmh));

  // Puissance de pont : allure du groupe devant (ou allure actuelle) + surcout aero pour combler l'ecart.
  const referencePower = Math.max(currentPowerW, groupAheadPowerW ?? currentPowerW);
  const aeroSurgeW = Math.round(closingDeltaKmh * 18 + 20);
  const bridgePowerW = Math.round(referencePower + aeroSurgeW);

  const check = assessAttack({
    model,
    balanceJ,
    targetPower: bridgePowerW,
    remainingS: bridgeSeconds,
  });

  const costJ = Math.max(0, bridgePowerW - model.cp) * bridgeSeconds;
  const afterBridgeJ = balanceJ - costJ;
  const balancePercent = Math.round((balanceJ / model.wPrime) * 100);
  const afterBridgeBalancePercent = Math.round((afterBridgeJ / model.wPrime) * 100);

  let verdict: BridgeVerdict;
  if (!check.holdsToFinish || afterBridgeBalancePercent < 10) {
    verdict = "stay";
  } else if (gapS > 15 || afterBridgeBalancePercent < 25) {
    verdict = "wait";
  } else if (remainingS !== undefined && remainingS > 0 && remainingS < bridgeSeconds * 1.2) {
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
    bridgeSeconds,
    balancePercent,
    afterBridgeBalancePercent,
    ...(remainingS !== undefined && remainingS > 0 && { remainingS: Math.round(remainingS) }),
    ...(hr !== undefined && { hr: Math.round(hr) }),
    profileLikelyLow: balanceJ < 0,
  };
}
