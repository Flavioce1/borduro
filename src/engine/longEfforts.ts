import { sustainablePower, type CriticalPowerModel } from "./criticalPower";

/**
 * CP + W′/t is a model of efforts of about 2 to 20 minutes. Past an hour it settles on critical power for ever, which
 * nobody holds: tests to exhaustion at critical power end after 20 minutes to a little over an hour. From
 * LONG_EFFORT_S on, the power falls from the model's own one-hour power along the power law through the rider's 5 and
 * 20-minute efforts. See docs/PHYSIOLOGY.md.
 */
export const LONG_EFFORT_S = 3600;
const FIVE_MIN_S = 300;
const TWENTY_MIN_S = 1200;

/** Exponent of the power law P ∝ t^e through the model's 5 and 20-minute powers (negative). */
function exponentOf(model: CriticalPowerModel): number {
  return Math.log(sustainablePower(model, TWENTY_MIN_S) / sustainablePower(model, FIVE_MIN_S)) / Math.log(TWENTY_MIN_S / FIVE_MIN_S);
}

/** The highest average power for an effort of `seconds`: no limit up to an hour, where the reserve alone decides. */
export function longEffortCap(model: CriticalPowerModel, seconds: number): number {
  if (seconds <= LONG_EFFORT_S) return Number.POSITIVE_INFINITY;
  return sustainablePower(model, LONG_EFFORT_S) * (seconds / LONG_EFFORT_S) ** exponentOf(model);
}

/** The same limit read the other way: how long `power` can be held, Infinity from the one-hour power up. */
export function longEffortSeconds(model: CriticalPowerModel, power: number): number {
  const hourW = sustainablePower(model, LONG_EFFORT_S);
  if (power >= hourW || !(power > 0)) return Number.POSITIVE_INFINITY;
  return LONG_EFFORT_S * (power / hourW) ** (1 / exponentOf(model));
}
