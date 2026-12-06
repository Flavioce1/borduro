import type { AthleteProfile } from "./types";
import type { PowerCurvePoint } from "./engine/powerCurve";

export interface ProfileOptions {
  /** Factor applied to personal bests (0.5 to 1). 0.95 = stay 5% below the best numbers. */
  safety?: number;
  /** Bests known from elsewhere (e.g. outdoor rides), merged by keeping the higher value. */
  extra?: { best5min?: number; best20min?: number };
}

/** Builds the CP model profile from the power curve (seconds -> watts). */
export function profileFromCurve(
  curve: readonly PowerCurvePoint[],
  { safety = 0.95, extra = {} }: ProfileOptions = {},
): AthleteProfile {
  if (!(safety > 0.5 && safety <= 1)) throw new Error("The safety factor must be between 0.5 and 1.");
  const at = (s: number) => curve.find((p) => p.windowS === s)?.watts;
  const p5 = Math.max(at(300) ?? 0, extra.best5min ?? 0);
  const p20 = Math.max(at(1200) ?? 0, extra.best20min ?? 0);
  if (p5 <= 0 || p20 <= 0) throw new Error("A 5-min or 20-min effort is missing.");
  return { best5min: p5 * safety, best20min: p20 * safety };
}
