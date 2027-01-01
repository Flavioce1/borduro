import { isLocalAddress } from "./address";

/** What the answer is for: a question asked during a race (`live`), or anything outside one (`debrief`). */
export type CoachUse = "live" | "debrief";

export interface Bounds {
  /** Until the first piece of visible text (ms). */
  firstText: number;
  /** Until the end of the answer (ms). */
  total: number;
}

/**
 * How long an answer is waited for depends on its use and on where the model runs, never on who provides it.
 * During a race, a cloud model starts in a couple of seconds or is given up; one on this computer or the home network
 * can load on its first question and stream slower. Outside a race the rider can wait: 45 s covers the slowest
 * measured start of Grok (39.3 s) with a margin, where 30 s would have cut 2 answers of 147.
 */
export const COACH_TIMEOUT_MS: Record<CoachUse, Record<"cloud" | "local", Bounds>> = {
  live: { cloud: { firstText: 6000, total: 15_000 }, local: { firstText: 20_000, total: 35_000 } },
  debrief: { cloud: { firstText: 45_000, total: 60_000 }, local: { firstText: 45_000, total: 60_000 } },
};

/** Past the wait allowed during a race, the page says that the model is still at work, and how long that can take. */
export const THINKING_AFTER_MS = COACH_TIMEOUT_MS.live.cloud.firstText;

/** The bounds of an answer, from its use and the address of the model. */
export const boundsFor = (use: CoachUse, baseUrl: string): Bounds => COACH_TIMEOUT_MS[use][isLocalAddress(baseUrl) ? "local" : "cloud"];
