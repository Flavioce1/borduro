import { MAX_POWER_W } from "./powerCurve";
import { sustainablePower, type CriticalPowerModel } from "./criticalPower";
import { longEffortCap } from "./longEfforts";

/**
 * CP + W′/t is a model of efforts of a few minutes. Under about two minutes it promises powers nobody has: with 50 m
 * to go it gives thousands of watts. There, the rider's own best 5 seconds and best minute are the limit.
 */
export interface ShortBests {
  best5sW?: number;
  best1minW?: number;
}

const SPRINT_S = 5;
const MINUTE_S = 60;
/** The shortest effort the model alone can speak for. */
export const MODEL_FROM_S = 120;
/** The history rarely holds a true all-out effort: allow a little more than the best seen. */
const MARGIN = 1.05;

/** The highest believable power for `seconds`, from the rider's best efforts; MAX_POWER_W when they are unknown. */
export function effortCap(seconds: number, bests: ShortBests | undefined): number {
  const sprint = bests?.best5sW !== undefined && bests.best5sW > 0 ? bests.best5sW * MARGIN : MAX_POWER_W;
  const minute = bests?.best1minW !== undefined && bests.best1minW > 0 ? bests.best1minW * MARGIN : sprint;
  if (seconds <= SPRINT_S) return Math.min(MAX_POWER_W, sprint);
  if (seconds >= MINUTE_S) return Math.min(MAX_POWER_W, minute);
  const share = Math.log(seconds / SPRINT_S) / Math.log(MINUTE_S / SPRINT_S);
  return Math.min(MAX_POWER_W, sprint + (minute - sprint) * share);
}

/** Longest time (seconds) a power is believable for, from the same best efforts; Infinity when they do not limit it. */
export function believableSeconds(power: number, bests: ShortBests | undefined): number {
  const minute = effortCap(MINUTE_S, bests);
  if (power <= minute) return Number.POSITIVE_INFINITY;
  const sprint = effortCap(SPRINT_S, bests);
  if (power > sprint) return 0;
  return SPRINT_S * (MINUTE_S / SPRINT_S) ** ((sprint - power) / (sprint - minute));
}

/**
 * False under two minutes when no ride gives the rider's best 5 seconds or best minute (a profile made of typed powers):
 * nobody knows what they can do then.
 */
export const shortLimitKnown = (seconds: number, bests: ShortBests | undefined): boolean =>
  seconds >= MODEL_FROM_S || !!bests?.best5sW || !!bests?.best1minW;

/**
 * The highest power that can be held for `seconds` from the current reserve. The one place this is worked out.
 * Where it is not known (see shortLimitKnown), the two-minute power at most: that much can be held, more is a guess.
 * Never under critical power up to an hour; past it, the limit of long efforts (src/engine/longEfforts.ts).
 */
export function maxPowerFor(model: CriticalPowerModel, balanceJ: number, seconds: number, bests?: ShortBests): number {
  if (!(seconds > 0)) throw new Error("Duration must be positive.");
  const cap = shortLimitKnown(seconds, bests) ? effortCap(seconds, bests) : sustainablePower(model, MODEL_FROM_S);
  const fromReserve = Math.max(model.cp, Math.min(model.cp + Math.max(balanceJ, 0) / seconds, cap));
  return Math.min(fromReserve, longEffortCap(model, seconds));
}
