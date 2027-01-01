import type { Verdict } from "../../src/coach/decide";
import { cleanQuestion } from "../../src/coach/free";
import { BALANCE_PERCENT_BOUNDS, boundedBalance, MAX_DURATION_S } from "../../src/coach/live";
import { followUp, type FollowUp } from "../../src/live/trace";
import type { JournalAlert, RaceJournal, RideMode } from "./api";
import type { AiMode } from "./settings";

/**
 * What a finished race is summed up to before a model comments on it: computed facts of this race only. Never its
 * curves, its date, its route, its source file nor the rider's note. The page builds it, the main process checks it
 * (see app/main/debrief.ts).
 */
export interface DebriefSummary {
  mode: RideMode;
  /** Target distance of a race, to 100 m. */
  targetKm?: number;
  durationS: number;
  /** Absent when no power was measured, like the reserve that depends on it. */
  avgPowerW?: number;
  /** Percent, negative when the profile underestimates the rider. */
  lowestReservePercent?: number;
  /** How long the power signal was lost. */
  gapS: number;
  /** The app closed before the end: the figures stop there. */
  interrupted: boolean;
  /** The rider's answer to "Did the coach make you blow up?". */
  blewUp?: boolean;
  /** Oldest first, MAX_DEBRIEF_ADVICE at most. */
  advice: DebriefAdvice[];
}

export interface DebriefAdvice {
  kind: "answer" | "alert";
  atS: number;
  /** The question asked, or the title of the alert; cleaned like a free question (see cleanQuestion). */
  title: string;
  verdict?: Verdict;
  /** There was not enough data to answer. */
  refused: boolean;
  useful?: boolean;
  /** What the rider did in the two minutes that followed, when the curves cover them. */
  after?: FollowUp;
}

/**
 * Whether this mode comments on a finished race: every model of the rider's own, fast or not. The Borduro server does
 * not, since it only knows its own prompt.
 */
export const canDebrief = (mode: AiMode): mode is Exclude<AiMode, "none" | "server"> => mode !== "none" && mode !== "server";

/** The comment, or what went wrong and what to do next, in the language of the app. */
export type DebriefMessage = { ok: true; text: string } | { ok: false; message: string };

export const MAX_DEBRIEF_ADVICE = 30;

/** Wide enough for any real race, narrow enough to stop nonsense. */
export const DEBRIEF_BOUNDS = {
  targetKm: [0.1, 1000],
  durationS: [0, MAX_DURATION_S],
  powerW: [0, 3000],
  reservePercent: BALANCE_PERCENT_BOUNDS,
} as const satisfies Record<string, readonly [number, number]>;

export const DEBRIEF_VERDICTS: readonly Verdict[] = ["go", "partial", "no"];

const within = (value: number, [min, max]: readonly [number, number]) => value >= min && value <= max;

/** Nothing follows from a signal lost or back: the race review shows no follow-up there either. */
const ABOUT_A_SIGNAL = /^(?:power|hr)-(?:lost|unread|back)$/;

/** Sums up a race from its journal. `alertTitle` gives the headline of an alert, as the review shows it. */
export function debriefSummary(race: RaceJournal, alertTitle: (alert: JournalAlert) => string): DebriefSummary {
  const { summary, trace } = race;
  const mode = race.mode ?? "race";
  const targetKm = Math.round(race.raceDistanceM / 100) / 10;
  const clock = (atS: number) => Math.max(0, Math.round(atS));
  const after = (atS: number): Pick<DebriefAdvice, "after"> => {
    const did = trace && followUp(trace, atS);
    const usable = did && within(did.avgPower, DEBRIEF_BOUNDS.powerW) && [did.reserveFrom, did.reserveTo].every((v) => within(v, DEBRIEF_BOUNDS.reservePercent));
    return usable ? { after: did } : {};
  };
  const answers = race.exchanges.map((e): DebriefAdvice => {
    const verdict = DEBRIEF_VERDICTS.find((v) => v === e.verdict);
    const refused = e.refused === true;
    return {
      kind: "answer",
      atS: clock(e.atS),
      title: cleanQuestion(e.question),
      ...(verdict && { verdict }),
      refused,
      ...(e.useful !== undefined && { useful: e.useful }),
      ...(!refused && after(e.atS)),
    };
  });
  const alerts = (race.alerts ?? []).map((a): DebriefAdvice => ({
    kind: "alert",
    atS: clock(a.atS),
    title: cleanQuestion(alertTitle(a)),
    refused: false,
    ...(a.useful !== undefined && { useful: a.useful }),
    ...(!ABOUT_A_SIGNAL.test(a.rule) && after(a.atS)),
  }));
  return {
    mode,
    ...(mode === "race" && targetKm > 0 && { targetKm }),
    durationS: Math.round(summary.durationS),
    ...(summary.avgPower !== undefined && { avgPowerW: Math.round(summary.avgPower), lowestReservePercent: boundedBalance(summary.minBalancePercent) }),
    gapS: Math.round(summary.gapS),
    interrupted: race.interrupted === true,
    ...(race.bonked !== undefined && { blewUp: race.bonked }),
    // Past the limit, the last ones stay: the end of a race says the most about how it went.
    advice: [...answers, ...alerts].filter((a) => a.title).sort((a, b) => a.atS - b.atS).slice(-MAX_DEBRIEF_ADVICE),
  };
}
