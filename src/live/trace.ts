/**
 * The curves of a race for its review: average power, average heart rate and lowest W′ reserve, per time step.
 *
 * The number of steps is bounded. When a race outgrows it, steps are merged two by two, so a long ride keeps a
 * coarser curve instead of a bigger file. A step without a reading is null: the curve has a hole there, never a guess.
 */
export interface RaceTrace {
  /** Race time (s) of the first step; the advice of the race journal is on the same clock. */
  startS: number;
  /** Seconds covered by each step. */
  stepS: number;
  /** Critical power (W) the race was coached with. */
  cp: number;
  /** Average power (W) of each step. */
  power: (number | null)[];
  /** Average heart rate (bpm) of each step. */
  hr: (number | null)[];
  /** Lowest reserve reached in each step, in percent of W′ (negative when the profile underestimates the rider). */
  reserve: (number | null)[];
}

export const TRACE_STEP_S = 5;
/** One hour at TRACE_STEP_S. */
export const TRACE_MAX_STEPS = 720;

interface Step {
  energyJ: number;
  powerS: number;
  hrSum: number;
  hrCount: number;
  reserve: number | undefined;
}

const emptyStep = (): Step => ({ energyJ: 0, powerS: 0, hrSum: 0, hrCount: 0, reserve: undefined });

const lowest = (a: number | undefined, b: number | undefined) =>
  a === undefined ? b : b === undefined ? a : Math.min(a, b);

const merge = (a: Step, b: Step): Step => ({
  energyJ: a.energyJ + b.energyJ,
  powerS: a.powerS + b.powerS,
  hrSum: a.hrSum + b.hrSum,
  hrCount: a.hrCount + b.hrCount,
  reserve: lowest(a.reserve, b.reserve),
});

/** Builds the curves while the race goes on. Times are seconds since the first power sample. */
export class TraceRecorder {
  private stepS = TRACE_STEP_S;
  private steps: Step[] = [];

  /** A power sample held for `dtS` seconds, and the reserve after it (percent of W′). */
  addPower(atS: number, power: number, dtS: number, reservePercent: number): void {
    const step = this.stepAt(atS);
    if (!step) return;
    step.energyJ += power * dtS;
    step.powerS += dtS;
    step.reserve = lowest(step.reserve, reservePercent);
  }

  addHr(atS: number, hr: number): void {
    const step = this.stepAt(atS);
    if (!step) return;
    step.hrSum += hr;
    step.hrCount += 1;
  }

  private stepAt(atS: number): Step | undefined {
    if (!Number.isFinite(atS) || atS < 0) return undefined;
    while (Math.floor(atS / this.stepS) >= TRACE_MAX_STEPS) this.coarsen();
    const index = Math.floor(atS / this.stepS);
    while (this.steps.length <= index) this.steps.push(emptyStep());
    return this.steps[index];
  }

  private coarsen(): void {
    const merged: Step[] = [];
    for (let i = 0; i < this.steps.length; i += 2) {
      merged.push(merge(this.steps[i] as Step, this.steps[i + 1] ?? emptyStep()));
    }
    this.steps = merged;
    this.stepS *= 2;
  }

  /** Undefined until there is power to draw. `startS` is the race time of the first power sample. */
  snapshot(startS: number, cp: number): RaceTrace | undefined {
    if (!this.steps.some((s) => s.powerS > 0)) return undefined;
    return {
      startS: Math.round(startS),
      stepS: this.stepS,
      cp: Math.round(cp),
      power: this.steps.map((s) => (s.powerS > 0 ? Math.round(s.energyJ / s.powerS) : null)),
      hr: this.steps.map((s) => (s.hrCount > 0 ? Math.round(s.hrSum / s.hrCount) : null)),
      reserve: this.steps.map((s) => (s.reserve === undefined ? null : Math.round(s.reserve))),
    };
  }

  /** Carries on the curves of a race resumed after a restart; each saved step counts as a full one. */
  restore(saved: RaceTrace): void {
    this.stepS = saved.stepS;
    this.steps = saved.power.map((power, i) => {
      const hr = saved.hr[i] ?? null;
      return {
        energyJ: (power ?? 0) * saved.stepS,
        powerS: power === null ? 0 : saved.stepS,
        hrSum: (hr ?? 0) * saved.stepS,
        hrCount: hr === null ? 0 : saved.stepS,
        reserve: saved.reserve[i] ?? undefined,
      };
    });
  }
}

/**
 * No reading, nor any time in seconds, comes near this. Far past it, adding a few seconds to a number no longer changes
 * it: a review drawing such curves would never end.
 */
const MAX_VALUE = 1e7;
const isNumber = (value: unknown): value is number => typeof value === "number" && Math.abs(value) <= MAX_VALUE;

/** Checks curves read from disk: the review leaves damaged ones out and shows the rest of the race. */
export function isRaceTrace(value: unknown): value is RaceTrace {
  if (typeof value !== "object" || value === null) return false;
  const { startS, stepS, cp, power, hr, reserve } = value as Record<string, unknown>;
  const isSeries = (series: unknown): series is (number | null)[] =>
    Array.isArray(series) && series.length <= TRACE_MAX_STEPS && series.every((v) => v === null || isNumber(v));
  return isNumber(startS) && isNumber(stepS) && stepS > 0 && isNumber(cp) && cp > 0 &&
    isSeries(power) && isSeries(hr) && isSeries(reserve) &&
    power.length > 0 && hr.length === power.length && reserve.length === power.length;
}

/** How long after a piece of advice the review looks. */
export const FOLLOW_UP_S = 120;

/** What the rider did after a piece of advice. */
export interface FollowUp {
  avgPower: number;
  /** Reserve (percent) when the advice was given, and FOLLOW_UP_S later. */
  reserveFrom: number;
  reserveTo: number;
}

/**
 * Undefined when the curves do not cover the two minutes that follow: near the finish, or over a dropout. On a long ride
 * a step lasts up to 40 s and rarely starts with the advice: each one counts for the part of the two minutes it covers.
 */
export function followUp(trace: RaceTrace, atS: number): FollowUp | undefined {
  // Counted in steps from the start of the curves.
  const from = (atS - trace.startS) / trace.stepS;
  const to = from + FOLLOW_UP_S / trace.stepS;
  if (from < 0 || to > trace.power.length) return undefined;
  let energy = 0;
  let covered = 0;
  for (let i = Math.floor(from); i < to; i++) {
    const watts = trace.power[i];
    if (watts == null) continue;
    const share = Math.min(i + 1, to) - Math.max(i, from);
    energy += watts * share;
    covered += share;
  }
  const reserveFrom = reserveAt(trace, from);
  const reserveTo = reserveAt(trace, to);
  if (reserveFrom === undefined || reserveTo === undefined || covered < 0.8 * (to - from)) return undefined;
  return { avgPower: Math.round(energy / covered), reserveFrom, reserveTo };
}

/**
 * The reserve at a moment counted in steps. A step only keeps its lowest value, reached at its end while the reserve falls
 * and at its start while it comes back: between two steps, the reserve is the higher of their two values.
 */
function reserveAt({ reserve }: RaceTrace, at: number): number | undefined {
  const i = Math.min(Math.floor(at), reserve.length - 1);
  const own = reserve[i];
  if (own == null) return undefined;
  const start = Math.max(own, reserve[i - 1] ?? own);
  const end = Math.max(own, reserve[i + 1] ?? own);
  return Math.round(start + (end - start) * (at - i));
}

/** One row of the table under the curves. */
export interface TraceRow {
  fromS: number;
  toS: number;
  avgPower: number | undefined;
  avgHr: number | undefined;
  minReserve: number | undefined;
}

/** The curves as a table of ten rows or so, on round durations. */
export function traceRows(trace: RaceTrace): TraceRow[] {
  const endS = trace.startS + trace.power.length * trace.stepS;
  const everyS = niceTimeStep(endS - trace.startS, 10);
  const rows: TraceRow[] = [];
  const mean = (values: (number | null)[]) => {
    const known = values.filter((v) => v !== null);
    return known.length > 0 ? Math.round(known.reduce((sum, v) => sum + v, 0) / known.length) : undefined;
  };
  for (let fromS = Math.floor(trace.startS / everyS) * everyS; fromS < endS; fromS += everyS) {
    const toS = fromS + everyS;
    const inRow = (_: unknown, i: number) => {
      const atS = trace.startS + i * trace.stepS;
      return atS >= fromS && atS < toS;
    };
    const reserve = trace.reserve.filter(inRow).filter((v) => v !== null);
    rows.push({
      fromS: Math.max(fromS, trace.startS),
      toS: Math.min(toS, endS),
      avgPower: mean(trace.power.filter(inRow)),
      avgHr: mean(trace.hr.filter(inRow)),
      minReserve: reserve.length > 0 ? Math.min(...reserve) : undefined,
    });
  }
  return rows;
}

/** A round duration that cuts `spanS` into at most `parts` pieces or so. */
export function niceTimeStep(spanS: number, parts: number): number {
  const steps = [5, 10, 30, 60, 120, 300, 600, 900, 1200, 1800, 3600];
  return steps.find((s) => spanS / s <= parts) ?? Math.ceil(spanS / parts / 3600) * 3600;
}
