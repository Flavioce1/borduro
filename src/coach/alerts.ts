import type { CriticalPowerModel } from "../engine/criticalPower";
import { maxPowerFor } from "../engine/shortEfforts";
import { featuresAhead, MIN_LENGTH_M, type FeatureAhead } from "../race/ahead";
import { finishClock, maxPowerOnCourse } from "../race/timeToFinish";
import { CLIMB_READ_M, trusted, type CourseContext } from "./ahead";
import { cautionText, fmtDuration } from "./answer";
import { holdSeconds, RIDE_HORIZON_S } from "./hold";
import type { Language } from "./language";
import { cautions, stopCaution, type Caution, type LiveFacts } from "./live";
import type { Mode } from "./request";
import type { RiderFacts } from "./rider";

/**
 * The coach speaks first: short spoken alerts during a race or a ride, without being asked.
 *
 * Every alert is decided by a fixed rule from data the app already trusts, and said with a fixed template in the
 * rider's language. No language model is involved, so an alert is instant and can only say numbers the engine
 * computed. A rule never reads the value of a lost signal: the live facts leave those values out (see live.ts).
 *
 * Each rule keeps its own hysteresis, so a value hovering around a threshold does not flicker; the monitor adds a
 * cooldown per alert, a global cap and silence while the rider asks or listens.
 *
 * Adding a rule means writing one more AlertRule and adding it to defaultAlertRules(): give AlertInput the field it
 * needs, check it, return a candidate.
 */

/** What the rules see, every half second or so. */
export interface AlertInput {
  /** A steady clock, in seconds: hysteresis, cooldowns and the cap are measured on it. */
  nowS: number;
  mode: Mode;
  language: Language;
  model: CriticalPowerModel;
  /** W′ balance in joules. Only read while power is fresh: without power the balance is frozen, not current. */
  balanceJ: number;
  /** The ride right now, as the coach sees it: stale or implausible signals are in `lost` and their values left out. */
  live: LiveFacts;
  /** Normal gaps between FIT writes hide stale values but do not mean the file stopped updating. */
  fileActive?: Partial<Record<"power" | "hr", boolean>>;
  /** The last power received, W, however old: silent after a 0, a power meter may only be asleep. */
  lastPowerW?: number;
  /** Read on the game's screen: a lost value means that the game is no longer read, not that a sensor failed. */
  onScreen?: Partial<Record<"power" | "hr", boolean>>;
  rider?: RiderFacts;
  /** Race only: distance to the finish and the recent speed. `estimated` when the game stopped logging positions. */
  progress?: { remainingM: number; speedKmh: number; estimated?: boolean };
  /** Race only: nobody rides it any more, past the finish or before it (they left the ride, or closed the game). */
  over?: boolean;
  /** The speed of the moment, when it is known: in a sprint, far above the recent one of `progress`. */
  speedKmh?: number;
  /**
   * The known road and the rider's place on it. In a race, the power to hold to the finish is then worked out on the
   * profile, as for a question; without it (or on a low-confidence profile), from distance ÷ recent speed.
   */
  course?: CourseContext;
}

/** When the monitor must stay silent. */
export interface AlertGate {
  /** The coach is speaking, the rider is recording, a question is waiting for its answer, or the rider was told to stop. */
  busy: boolean;
  /** When the last answer to the rider's question arrived, on the same clock as AlertInput.nowS. */
  lastAnswerS?: number;
}

/** An alert a rule would like to say now. */
export interface AlertCandidate {
  /** Stable name of this alert, kept in the race journal ("reserve-below-25", "power-lost"…). */
  id: string;
  /** Higher is more urgent. */
  priority: number;
  /** The same alert is not said again within this many seconds. */
  cooldownS: number;
  text: string;
  /** The alerts this one closes ("power-back" closes "power-lost"): it may follow them within the cap. */
  closes?: readonly string[];
  /** True when the alert may follow another one within the cap, still after the minimum gap. */
  ignoresCap?: boolean;
}

/** What the rules share on one tick: the input, plus what is worked out once for all of them. */
export interface AlertFrame extends AlertInput {
  /** True when power is fresh, so the balance and the power averages describe now. */
  powerFresh: boolean;
  balancePercent: number;
  /** Race: the finish line is crossed, or the rider left before it. Only a warning sign is then the coach's business. */
  over: boolean;
  /** Race: the final sprint, the last FINAL_SPRINT_S to the line. */
  sprint: boolean;
  /** A warning sign that overrides any push (see stopCaution): no alert may then encourage a harder effort. */
  caution?: Caution;
  /**
   * Race: the highest power the rider can hold to the finish, on the known road when there is one, else from
   * distance ÷ recent speed; undefined without a finish to time. Worked out on first use only, once per tick.
   */
  finishPowerW: () => number | undefined;
}

export interface AlertRule {
  /**
   * Looks at the frame and returns the alert it wants said now, if any. Called on every tick, even while the monitor
   * is silent, so the rule's hysteresis follows the ride; it keeps returning its candidate until it is handled.
   */
  check(frame: AlertFrame): AlertCandidate | undefined;
  /** The candidate was said (`spoken`), or dropped by its cooldown: either way it is handled. */
  handled(candidate: AlertCandidate, nowS: number, spoken: boolean): void;
  /**
   * A rule that remembers what it said (a level passed, a warning already given) names that memory, so a race
   * resumed after a restart does not say it again: `save` returns it as plain data, `load` takes it back and must
   * ignore anything it does not recognize.
   */
  key?: string;
  save?(): unknown;
  load?(saved: unknown): void;
}

/** What the monitor keeps across a restart: when each alert was last said, the last one, and the rules' memory. */
export interface AlertMonitorSnapshot {
  /** Alert id → when it was said, on AlertInput.nowS's clock (wall-clock seconds in the app). */
  heard: Record<string, number>;
  last?: { atS: number; priority: number; id: string };
  rules: Record<string, unknown>;
}

/** An alert that was said. */
export interface CoachAlert {
  /** The candidate's id. */
  rule: string;
  priority: number;
  text: string;
}

/** At most one alert in this window, unless a more urgent one comes up. */
export const ALERT_CAP_S = 90;
/** Even an urgent alert waits this long after the previous one, so two alerts never run into each other. */
export const ALERT_MIN_GAP_S = 20;
/** After the coach answered the rider, it lets the answer sink in before speaking up. */
export const QUIET_AFTER_ANSWER_S = 15;

export const PRIORITY = {
  caution: 100,
  signalLost: 90,
  reserveCritical: 80,
  reserveLow: 70,
  milestone: 60,
  climbAhead: 55,
  signalBack: 50,
  reserveBack: 40,
  overCp: 30,
} as const;

/** Reserve levels announced on the way down, in percent of W′, and how far back up the reserve must go to re-arm. */
export const RESERVE_LEVELS = [50, 25, 10] as const;
export const RESERVE_REARM_POINTS = 10;
const RESERVE_COOLDOWN_S = 180;
/**
 * This close to the line, at the speed of the moment, the rider sprints: "stay under 740 W" would be said over the
 * sprint, about a reserve that is there to be emptied.
 */
export const FINAL_SPRINT_S = 20;
/** "Reserve back": after dipping under this level, the reserve climbed back to that one. */
export const RESERVE_DIP = 35;
export const RESERVE_BACK = 60;
const RESERVE_BACK_COOLDOWN_S = 180;
/** Riding this many times CP, the rider has already gone again. */
const GONE_AGAIN = 1.1;
/** A warning sign must last this long to be said, and be gone this long before it can be said again. */
export const CAUTION_CONFIRM_S = 20;
export const CAUTION_CLEAR_S = 60;
const CAUTION_COOLDOWN_S = 300;
/** A signal must be lost (or back) this long before it is said; "back" is only worth saying shortly after. */
export const SIGNAL_CONFIRM_S = 5;
const SIGNAL_BACK_WINDOW_S = 30;
const SIGNAL_COOLDOWN_S = 120;
/**
 * A power meter can fall asleep when the pedals stop. Silent after 0 W, it is only missed after this long, the time the
 * game's file needs to show the stop, and never while the rider stands still.
 */
const ASLEEP_CONFIRM_S = 45;
const STANDING_KMH = 1;
/**
 * Race milestones, in km to go. One said more than 5 % past its distance, behind another alert, gives the distance
 * there is by then; more than 25 % past, it is no longer news. That far before it, it is again.
 */
export const MILESTONES_KM = [5, 2, 1] as const;
const MILESTONE_ROUND_SHARE = 0.05;
const MILESTONE_LATE_SHARE = 0.25;
const FINALE_KM = 2;
/** A climb is announced from this far; closer than the second distance it is no longer news. */
export const CLIMB_FROM_M = 800;
export const CLIMB_UNTIL_M = 150;
/** Share of W′ (percent) still there at the top of a climb ridden at the power given, unless the finish is up there. */
export const CLIMB_KEEP_PERCENT = 25;
/** A climb that ends this close to the finish line is the finish. */
const FINISH_CLIMB_M = 100;
/** Ride: the 30-second power above CP this long, then under it this long before it can be said again. */
export const OVER_CP_AFTER_S = 300;
export const OVER_CP_CLEAR_S = 60;
const OVER_CP_COOLDOWN_S = 600;

/** Decides when to speak: the rules propose, the monitor picks the most urgent alert and applies the limits. */
export class AlertMonitor {
  private readonly heard = new Map<string, number>();
  private last: { atS: number; priority: number; id: string } | undefined;

  constructor(private readonly rules: readonly AlertRule[] = defaultAlertRules()) {}

  snapshot(): AlertMonitorSnapshot {
    const rules: Record<string, unknown> = {};
    for (const rule of this.rules) if (rule.key && rule.save) rules[rule.key] = rule.save();
    return { heard: Object.fromEntries(this.heard), ...(this.last && { last: { ...this.last } }), rules };
  }

  /** Takes back a saved state; values of the wrong type are left out, so a damaged file only loses that part. */
  restore(saved: AlertMonitorSnapshot): void {
    this.heard.clear();
    for (const [id, atS] of Object.entries(saved.heard ?? {})) if (Number.isFinite(atS)) this.heard.set(id, atS);
    const last = saved.last;
    if (last && Number.isFinite(last.atS) && Number.isFinite(last.priority) && typeof last.id === "string") {
      this.last = { atS: last.atS, priority: last.priority, id: last.id };
    }
    if (typeof saved.rules !== "object" || saved.rules === null) return;
    for (const rule of this.rules) if (rule.key && rule.load && Object.hasOwn(saved.rules, rule.key)) rule.load(saved.rules[rule.key]);
  }

  tick(input: AlertInput, gate: AlertGate): CoachAlert | undefined {
    const frame = toFrame(input);
    const open: { rule: AlertRule; candidate: AlertCandidate }[] = [];
    for (const rule of this.rules) {
      const candidate = rule.check(frame);
      if (!candidate) continue;
      const heardAt = this.heard.get(candidate.id);
      // Said a moment ago: let it go quietly rather than repeat it, or say it late.
      if (heardAt !== undefined && input.nowS - heardAt < candidate.cooldownS) rule.handled(candidate, input.nowS, false);
      else open.push({ rule, candidate });
    }
    const best = open.reduce<(typeof open)[number] | undefined>(
      (top, item) => (!top || item.candidate.priority > top.candidate.priority ? item : top),
      undefined,
    );
    if (!best || !this.maySpeak(best.candidate, input.nowS, gate)) return undefined;
    best.rule.handled(best.candidate, input.nowS, true);
    this.heard.set(best.candidate.id, input.nowS);
    this.last = { atS: input.nowS, priority: best.candidate.priority, id: best.candidate.id };
    return { rule: best.candidate.id, priority: best.candidate.priority, text: best.candidate.text };
  }

  /**
   * Never over the rider, never right after an answer, at most one alert per cap unless a more urgent one (or the
   * one that closes the last alert).
   */
  private maySpeak(candidate: AlertCandidate, nowS: number, gate: AlertGate): boolean {
    if (gate.busy) return false;
    if (gate.lastAnswerS !== undefined && nowS - gate.lastAnswerS < QUIET_AFTER_ANSWER_S) return false;
    if (!this.last) return true;
    const gap = nowS - this.last.atS;
    if (gap < ALERT_MIN_GAP_S) return false;
    return gap >= ALERT_CAP_S || candidate.priority > this.last.priority || candidate.closes?.includes(this.last.id) || candidate.ignoresCap === true;
  }
}

function toFrame(input: AlertInput): AlertFrame {
  const caution = stopCaution(cautions(input.live, input.rider), input.mode);
  let finish: { powerW: number | undefined } | undefined;
  return {
    ...input,
    powerFresh: input.live.powerW !== undefined,
    balancePercent: (input.balanceJ / input.model.wPrime) * 100,
    over: input.mode === "race" && (input.over === true || (input.progress !== undefined && input.progress.remainingM <= 0)),
    sprint: inFinalSprint(input),
    ...(caution && { caution }),
    finishPowerW: () => (finish ??= { powerW: powerToFinish(input) }).powerW,
  };
}

function inFinalSprint({ mode, progress, speedKmh = 0 }: AlertInput): boolean {
  return mode === "race" && progress !== undefined && progress.remainingM / (Math.max(speedKmh, progress.speedKmh) / 3.6) < FINAL_SPRINT_S;
}

/**
 * The highest power to the finish, worked out as the answer to a question does (src/coach/answer.ts): ridden on the
 * known profile ahead when the route is known and trusted, else over distance ÷ recent speed.
 */
function powerToFinish(input: AlertInput): number | undefined {
  const p = input.progress;
  if (input.mode !== "race" || !p || !(p.remainingM > 0)) return undefined;
  const course = trusted(input.course) ? input.course : undefined;
  const clock = course && finishClock(course.profile, course.positionM, course.positionM + p.remainingM, course.road);
  if (clock) return Math.round(maxPowerOnCourse(input.model, input.balanceJ, clock, input.rider));
  if (!(p.speedKmh > 0)) return undefined;
  return Math.round(maxPowerFor(input.model, input.balanceJ, p.remainingM / (p.speedKmh / 3.6), input.rider));
}

/** The rules of this version, most urgent first. */
export function defaultAlertRules(): AlertRule[] {
  return [
    cautionRule(),
    signalRule("power"),
    signalRule("hr"),
    reserveLowRule(),
    milestoneRule(),
    climbAheadRule(),
    reserveBackRule(),
    overCpRule(),
  ];
}

/**
 * Reserve 50, 25 and 10 % on the way down, with what to hold: to the finish in a race, for 20 minutes otherwise. Not in
 * the final sprint.
 */
export function reserveLowRule(levels: readonly number[] = RESERVE_LEVELS): AlertRule {
  const armed = new Map<number, boolean>(levels.map((level) => [level, true]));
  let percent = 100;
  return {
    check(f) {
      if (!f.powerFresh || f.over || f.sprint) return undefined;
      percent = f.balancePercent;
      for (const level of levels) if (percent >= level + RESERVE_REARM_POINTS) armed.set(level, true);
      const crossed = levels.filter((level) => armed.get(level) && percent < level);
      if (crossed.length === 0) return undefined;
      const level = Math.min(...crossed);
      return {
        id: `reserve-below-${level}`,
        priority: level <= 10 ? PRIORITY.reserveCritical : PRIORITY.reserveLow,
        cooldownS: RESERVE_COOLDOWN_S,
        text: reserveLowText(f, level),
      };
    },
    handled() {
      // Every level above the reserve is now behind: one alert for a fall through several of them.
      for (const level of levels) if (percent < level) armed.set(level, false);
    },
    key: "reserve-low",
    save: () => levels.filter((level) => armed.get(level) === false),
    load(saved) {
      if (!Array.isArray(saved)) return;
      for (const level of levels) armed.set(level, !saved.includes(level));
    },
  };
}

function reserveLowText(f: AlertFrame, level: number): string {
  const fr = f.language === "fr";
  const head = f.balancePercent <= 0
    ? fr ? "Réserve vide." : "Reserve empty."
    : fr ? `Réserve sous ${level} %.` : `Reserve under ${level}%.`;
  // As for the milestones: no power is offered while a warning sign says to ease off.
  if (f.caution) return head;
  const watts = f.finishPowerW();
  if (watts !== undefined) {
    return fr ? `${head} Reste sous ${watts} W jusqu’à l’arrivée.` : `${head} Stay under ${watts} W to the finish.`;
  }
  const rideWatts = Math.round(maxPowerFor(f.model, f.balanceJ, RIDE_HORIZON_S, f.rider));
  const minutes = RIDE_HORIZON_S / 60;
  return fr ? `${head} ${rideWatts} W max sur les ${minutes} prochaines minutes.` : `${head} ${rideWatts} W max for the next ${minutes} minutes.`;
}

/**
 * The reserve climbed back after a hard effort: the rider can go again. Never while a warning sign is on, and a rider
 * who stopped pedalling hears it when they start again, if they do.
 */
export function reserveBackRule(): AlertRule {
  let dipped = false;
  return {
    check(f) {
      if (!f.powerFresh) return undefined;
      if (f.balancePercent < RESERVE_DIP) dipped = true;
      if (!dipped || f.balancePercent < RESERVE_BACK || f.caution) return undefined;
      if (f.over) {
        // Back while nobody was racing: no news for the start of the next race.
        dipped = false;
        return undefined;
      }
      // Held back by another alert, it would come in the middle of the next attack, just before "reserve under 50%".
      if ((f.live.powerW ?? 0) > GONE_AGAIN * f.model.cp) return undefined;
      if (f.live.avg30sW === 0) return undefined;
      return {
        id: `reserve-back-${RESERVE_BACK}`,
        priority: PRIORITY.reserveBack,
        cooldownS: RESERVE_BACK_COOLDOWN_S,
        text: f.language === "fr"
          ? `Réserve remontée à ${RESERVE_BACK} % : tu peux relancer.`
          : `Reserve back to ${RESERVE_BACK}%: you can go again.`,
      };
    },
    handled() {
      dipped = false;
    },
    key: "reserve-back",
    save: () => dipped,
    load(saved) {
      if (typeof saved === "boolean") dipped = saved;
    },
  };
}

/** The warning signs of live.ts that override a push (heart rate too high for the power, or at its highest in a ride). */
export function cautionRule(): AlertRule {
  let current: Caution | undefined;
  let since = 0;
  let said = false;
  let clearSince: number | undefined;
  return {
    check(f) {
      if (!f.caution) {
        current = undefined;
        if (said) {
          clearSince ??= f.nowS;
          if (f.nowS - clearSince >= CAUTION_CLEAR_S) said = false;
        }
        return undefined;
      }
      clearSince = undefined;
      if (f.caution !== current) {
        current = f.caution;
        since = f.nowS;
      }
      if (said || f.nowS - since < CAUTION_CONFIRM_S) return undefined;
      const sentence = cautionText(f.caution, f.language);
      return {
        id: `caution-${f.caution}`,
        priority: PRIORITY.caution,
        cooldownS: CAUTION_COOLDOWN_S,
        text: sentence.charAt(0).toLocaleUpperCase(f.language) + sentence.slice(1),
      };
    },
    handled(_candidate, _nowS, spoken) {
      // Not said (the last warning is recent): it stays open, and is said after the cooldown if the sign is still there.
      said = spoken;
    },
    key: "caution",
    save: () => said,
    load(saved) {
      if (typeof saved === "boolean") said = saved;
    },
  };
}

const SIGNAL_TEXT: Record<"power" | "hr", Record<"lost" | "unread" | "back" | "fileBack", Record<Language, string>>> = {
  power: {
    lost: { en: "Power signal lost: the numbers are paused.", fr: "Signal de puissance perdu : les chiffres sont en pause." },
    unread: { en: "The game's power is no longer read: the numbers are paused.", fr: "La puissance du jeu n’est plus lue : les chiffres sont en pause." },
    fileBack: { en: "Recorded power is available again.", fr: "La puissance enregistrée par le jeu est revenue." },
    back: { en: "Power is back: the numbers are live again.", fr: "La puissance est revenue : les chiffres repartent." },
  },
  hr: {
    lost: { en: "Heart rate signal lost.", fr: "Signal cardio perdu." },
    unread: { en: "The game's heart rate is no longer read.", fr: "Le cardio du jeu n’est plus lu." },
    fileBack: { en: "Recorded heart rate is available again.", fr: "Le cardio enregistré par le jeu est revenu." },
    back: { en: "Heart rate is back.", fr: "Le cardio est revenu." },
  },
};

/**
 * A signal that was there went stale or implausible, so the numbers built on it are paused; then it came back.
 * "Back" is only said after a "lost" that was said, and only shortly after the return. Once the race is over, a sensor
 * that falls asleep is no news; one still silent when the rider goes again is said then.
 */
export function signalRule(signal: "power" | "hr"): AlertRule {
  let lostSince: number | undefined;
  let okSince: number | undefined;
  let lostHandled = false;
  let lostSaid = false;
  return {
    check(f) {
      if (f.over) {
        lostSince = undefined;
        return undefined;
      }
      const file = f.fileActive?.[signal];
      const lost = !file && f.live.lost?.includes(signal);
      const ok = signal === "power" ? f.live.powerW !== undefined : f.live.hr !== undefined;
      if (lost) {
        okSince = undefined;
        lostSince ??= f.nowS;
        // The power was read in the same window: its alert says it for both.
        if (signal === "hr" && f.onScreen?.hr && f.onScreen.power && f.live.lost?.includes("power")) return undefined;
        const lostFor = f.nowS - lostSince;
        if (lostHandled || lostFor < SIGNAL_CONFIRM_S) return undefined;
        const kind = f.onScreen?.[signal] ? "unread" : "lost";
        const maybeAsleep = signal === "power" && kind === "lost" && f.lastPowerW === 0;
        if (maybeAsleep && (lostFor < ASLEEP_CONFIRM_S || (f.speedKmh ?? Infinity) < STANDING_KMH)) return undefined;
        return { id: `${signal}-${kind}`, priority: PRIORITY.signalLost, cooldownS: SIGNAL_COOLDOWN_S, text: SIGNAL_TEXT[signal][kind][f.language] };
      }
      lostSince = undefined;
      if (!file && !ok) return undefined;
      okSince ??= f.nowS;
      const okFor = f.nowS - okSince;
      if (okFor < SIGNAL_CONFIRM_S) return undefined;
      // Back for good: a new loss can be said again.
      lostHandled = false;
      if (!lostSaid) return undefined;
      if (okFor > SIGNAL_CONFIRM_S + SIGNAL_BACK_WINDOW_S) {
        lostSaid = false;
        return undefined;
      }
      return {
        id: `${signal}-back`,
        priority: PRIORITY.signalBack,
        // It only follows a "lost" that was said, and has its own cooldown: without its "back", that loss would seem to last.
        cooldownS: 0,
        text: SIGNAL_TEXT[signal][file ? "fileBack" : "back"][f.language],
        closes: [`${signal}-lost`, `${signal}-unread`],
      };
    },
    handled(candidate, _nowS, spoken) {
      if (!candidate.closes) {
        // Not said (the last loss was announced moments ago): it stays open, and is said after the cooldown if the
        // signal is still lost. Otherwise "power is back" would be the last thing the rider heard.
        lostHandled = spoken;
        // A loss said before this one, and still without its "back", keeps waiting for it.
        lostSaid ||= spoken;
      } else {
        lostSaid = false;
      }
    },
    key: `signal-${signal}`,
    save: () => lostSaid,
    load(saved) {
      // Restarting the app is what a rider tries on a lost signal: its "back" is then what they wait for.
      if (typeof saved === "boolean") lostHandled = lostSaid = saved;
    },
  };
}

/**
 * Race milestones: 5, 2 and 1 km to go, with the power the rider can hold to the line. Never in a ride, never on an
 * estimated distance, and never a milestone the race started past.
 */
export function milestoneRule(levelsKm: readonly number[] = MILESTONES_KM): AlertRule {
  const passed = new Set<number>();
  let seen = false;
  return {
    check(f) {
      if (f.mode !== "race" || !f.progress || f.progress.estimated || f.over) return undefined;
      const km = f.progress.remainingM / 1000;
      if (!seen) {
        seen = true;
        for (const level of levelsKm) if (km <= level) passed.add(level);
        return undefined;
      }
      // Well before it again: the race started again in another ride, or the rider corrected the distance.
      for (const level of passed) if (km > level * (1 + MILESTONE_LATE_SHARE)) passed.delete(level);
      const crossed = levelsKm.filter((level) => !passed.has(level) && km <= level);
      if (crossed.length === 0) return undefined;
      const level = Math.min(...crossed);
      for (const other of crossed) if (other !== level) passed.add(other);
      if (km < level * (1 - MILESTONE_LATE_SHARE)) {
        passed.add(level);
        return undefined;
      }
      return {
        id: `to-go-${level}km`,
        priority: PRIORITY.milestone,
        cooldownS: 0,
        text: milestoneText(f, km < level * (1 - MILESTONE_ROUND_SHARE) ? km : level),
        ...(level <= FINALE_KM && { ignoresCap: true }),
      };
    },
    handled(candidate) {
      const level = Number(/^to-go-([\d.]+)km$/.exec(candidate.id)?.[1]);
      if (Number.isFinite(level)) passed.add(level);
    },
    key: "milestone",
    save: () => ({ seen, passed: [...passed] }),
    load(saved) {
      if (typeof saved !== "object" || saved === null) return;
      const { seen: wasSeen, passed: levels } = saved as { seen?: unknown; passed?: unknown };
      if (!Array.isArray(levels) || typeof wasSeen !== "boolean") return;
      for (const level of levels) if (typeof level === "number" && levelsKm.includes(level)) passed.add(level);
      // The milestones passed before the restart are known: one passed during it is still said, unless too late.
      seen = wasSeen;
    },
  };
}

function oneDecimal(value: number, fr: boolean): string {
  const text = String(Math.round(value * 10) / 10);
  return fr ? text.replace(".", ",") : text;
}

function milestoneText(f: AlertFrame, km: number): string {
  const fr = f.language === "fr";
  const head = fr ? `Plus que ${oneDecimal(km, fr)} km` : `${oneDecimal(km, fr)} km to go`;
  // The power to the line needs a current reserve, and is never offered while a warning sign says to ease off.
  const watts = f.powerFresh && !f.caution ? f.finishPowerW() : undefined;
  if (watts === undefined) return `${head}.`;
  return fr ? `${head} : tu peux tenir ${watts} W jusqu’à la ligne.` : `${head}: you can hold ${watts} W to the line.`;
}

/**
 * A climb is coming, on a route the coach knows: how far, how long, how steep, and the power the rider can hold on
 * it. The climbs are those of "what's ahead?" and of the race window (featuresAhead). Never on a profile whose
 * passes disagree, never on an estimated position, and never for a climb whose top lies beyond the known road.
 */
export function climbAheadRule(): AlertRule {
  /** Foot of the last climb handled, in ride metres. */
  let handledM: number | undefined;
  let candidateM: number | undefined;
  return {
    check(f) {
      candidateM = undefined;
      if (!trusted(f.course) || f.course.estimated || f.over) return undefined;
      const { positionM } = f.course;
      // The game started a new ride file: its distance is back to zero, and the climbs are ahead again.
      if (handledM !== undefined && positionM < handledM - CLIMB_FROM_M - MIN_LENGTH_M) handledM = undefined;
      const finishM = f.mode === "race" && f.progress ? positionM + f.progress.remainingM : undefined;
      const climb = climbToAnnounce(f.course, finishM);
      // The foot can move a little as the profile gains passes: a climb is new only a climb's length further on.
      if (!climb || (handledM !== undefined && climb.startM < handledM + MIN_LENGTH_M)) return undefined;
      candidateM = climb.startM;
      return { id: "climb-ahead", priority: PRIORITY.climbAhead, cooldownS: 0, text: climbText(f, climb, finishM) };
    },
    handled() {
      handledM = candidateM;
    },
    key: "climb-ahead",
    save: () => handledM ?? null,
    load(saved) {
      if (typeof saved === "number" && Number.isFinite(saved)) handledM = saved;
    },
  };
}

function climbToAnnounce({ profile, positionM }: CourseContext, finishM: number | undefined): FeatureAhead | undefined {
  const { features } = featuresAhead(profile, positionM, CLIMB_READ_M, finishM !== undefined ? { untilM: finishM } : {});
  const climb = features.find((x) => x.kind === "climb" && !x.underway);
  return climb && !climb.cut && climb.inM <= CLIMB_FROM_M && climb.inM >= CLIMB_UNTIL_M ? climb : undefined;
}

function climbText(f: AlertFrame, climb: FeatureAhead, finishM: number | undefined): string {
  const fr = f.language === "fr";
  const inM = Math.round(climb.inM / 50) * 50;
  const metres = Math.round(climb.lengthM / 50) * 50;
  const length = metres < 1000 ? `${metres} m` : `${oneDecimal(climb.lengthM / 1000, fr)} km`;
  const head = fr
    ? `Montée dans ${inM} m : ${length} à ${oneDecimal(climb.gradePct, fr)} %.`
    : `Climb in ${inM} m: ${length} at ${oneDecimal(climb.gradePct, fr)}%.`;
  const atFinish = finishM !== undefined && climb.endM >= finishM - FINISH_CLIMB_M;
  const watts = climbPower(f, climb, atFinish);
  if (watts === undefined) return head;
  const where = atFinish ? (fr ? "jusqu’à la ligne" : "to the line") : fr ? "jusqu’en haut" : "to the top";
  return fr ? `${head} Tu peux tenir ${watts} W ${where}.` : `${head} You can hold ${watts} W ${where}.`;
}

/**
 * The power for a climb, timed on its own grades: all the reserve on a climb that ends at the finish (the same figure
 * as the milestones, from here to the line), else what leaves CLIMB_KEEP_PERCENT of it at the top. None without fresh
 * power, under a warning sign, or without the road model: the speed on the flat says nothing of the time on a climb.
 */
function climbPower(f: AlertFrame, climb: FeatureAhead, atFinish: boolean): number | undefined {
  if (!f.powerFresh || f.caution || !f.course?.road) return undefined;
  if (atFinish) return f.finishPowerW();
  const clock = finishClock(f.course.profile, climb.startM, climb.endM, f.course.road);
  if (!clock) return undefined;
  const spendJ = f.balanceJ - (CLIMB_KEEP_PERCENT / 100) * f.model.wPrime;
  return Math.round(maxPowerOnCourse(f.model, spendJ, clock, f.rider));
}

/** Ride: the 30-second power has stayed above critical power for 5 minutes; how long the rider lasts at this pace. */
export function overCpRule(): AlertRule {
  let overSince: number | undefined;
  let underSince: number | undefined;
  let said = false;
  return {
    check(f) {
      if (f.mode !== "ride") return undefined;
      const power = f.live.avg30sW;
      // Without a fresh 30-second power the stretch is broken: it starts again rather than being guessed.
      if (power === undefined) {
        overSince = undefined;
        return undefined;
      }
      if (power <= f.model.cp) {
        overSince = undefined;
        if (said) {
          underSince ??= f.nowS;
          if (f.nowS - underSince >= OVER_CP_CLEAR_S) said = false;
        }
        return undefined;
      }
      underSince = undefined;
      overSince ??= f.nowS;
      if (said || f.nowS - overSince < OVER_CP_AFTER_S) return undefined;
      return { id: "over-cp", priority: PRIORITY.overCp, cooldownS: OVER_CP_COOLDOWN_S, text: overCpText(f, holdSeconds(f.model, f.balanceJ, power, f.rider)) };
    },
    handled() {
      said = true;
    },
    key: "over-cp",
    save: () => said,
    load(saved) {
      if (typeof saved === "boolean") said = saved;
    },
  };
}

function overCpText(f: AlertFrame, holdS: number): string {
  const fr = f.language === "fr";
  const minutes = OVER_CP_AFTER_S / 60;
  const lasts = holdS < 60
    ? fr ? "moins d’une minute" : "less than a minute"
    : fr ? `environ ${fmtDuration(Math.round(holdS / 60) * 60, "fr")}` : `about ${Math.round(holdS / 60)} min`;
  return fr
    ? `Au-dessus de ton seuil depuis ${minutes} min : à ce rythme, tu tiens encore ${lasts}.`
    : `Above your critical power for ${minutes} minutes: at this pace you can hold ${lasts} more.`;
}
