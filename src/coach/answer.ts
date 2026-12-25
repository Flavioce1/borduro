import type { CriticalPowerModel } from "../engine/criticalPower";
import { assessBridge, noRoadLeft, type BridgeFacts } from "../rivals/assessBridge";
import { assessPelotonForm, type PelotonFormFacts } from "../rivals/assessPelotonForm";
import { assessRival, type RivalFacts } from "../rivals/assessRival";
import { clusterRivals } from "../rivals/groups";
import type { RivalsSnapshot } from "../rivals/types";
import type { Reading } from "../sensors/liveReadings";
import { finishClock, maxPowerOnCourse } from "../race/timeToFinish";
import { buildAheadFacts, climbGoesOn, nextClimb, topClock, trusted, type AheadFacts, type CourseContext } from "./ahead";
import { decide, decideForDuration, withoutFinish, type CoachFacts, type FinishBasis, type Verdict } from "./decide";
import { buildFreeFacts, cleanQuestion, riderNamed, withoutRiders } from "./free";
import { readable, readableQuestion } from "./heard";
import { decideHold, decideHorizon, RIDE_HORIZON_S, type HoldFacts } from "./hold";
import type { Language } from "./language";
import {
  boundedBalance,
  buildLiveFacts,
  cautions,
  decideZone,
  effortPower,
  filePowerAgeS,
  MAX_DURATION_S,
  stopCaution,
  zoneName,
  zoneOf,
  type Caution,
  type LiveFacts,
  type ZoneFacts,
} from "./live";
import type { Measure } from "./intentWords";
import { measureAsked, parseQuestion, type ParsedQuestion } from "./questions";
import { fitRiderFacts, type CoachRequest, type Mode } from "./request";
import type { RiderFacts } from "./rider";
import { buildStatusFacts, type StatusFacts } from "./status";
import { saysUnwell, unwellText } from "./unwell";

/** Default power increase when the question gives no number ("can I attack?"). */
export const DEFAULT_ATTACK_DELTA_W = 100;
/**
 * As a share of CP, the least an attack with no power given can be: the top of the threshold zone. Coasting, the average
 * plus the default can stay under CP, where nothing is taken from the reserve: the answer would be yes with none left.
 */
const MIN_ATTACK_OF_CP = 1.05;
const RIVALS_STALE_MS = 15_000;

export interface AnswerContext {
  model: CriticalPowerModel;
  power: Reading;
  hr?: Reading;
  cadence?: Reading;
  balanceJ: number;
  avg30s?: number;
  avg3min?: number;
  avg5min?: number;
  /** Change of the reserve over the last minute, in points of W′. */
  balanceTrend?: number;
  /** Heart-rate drift since minutes 5–10 of the ride, in percent. */
  hrDriftPct?: number;
  /** Rider weight (kg), used for W/kg and to compare against a rival's W/kg. */
  weightKg?: number;
  /** Race (finish line) or ride (none). Defaults to race. */
  mode?: Mode;
  /** The rider's profile and history (computed from all the rides on this computer). */
  rider?: RiderFacts;
  /** Live in-game speed (km/h), elapsed time (s), distance covered (m) and recent gradient (%), when known. */
  speedKmh?: number;
  elapsedS?: number;
  doneM?: number;
  gradePct?: number;
  /** Increase for "can I attack?" without a number (setting). Defaults to DEFAULT_ATTACK_DELTA_W. */
  defaultDeltaW?: number;
  /** Known race progress (game data or replay). `still`: a distance the rider typed, that no speed moves on. */
  progress?: { remainingM: number; speedKmh: number; still?: boolean };
  /** The course profile of the route ridden and the rider's position on it, when the route is known. */
  course?: CourseContext;
  /** Nearby riders read live (Sauce or replay), kept in memory only. */
  rivals?: RivalsSnapshot;
  /** Name of the game when it is not Zwift: its courses and its other riders are not known. */
  otherGame?: string;
  /** No game was seen: nothing tells where the rider is, nor who is around. */
  sensorsOnly?: boolean;
  /** ID of a selected rider (e.g. a click on a row of the Peloton table). */
  targetRiderId?: string;
  nowMs?: number;
  /** Language of the texts and of the coach's answer. Defaults to English. */
  language?: Language;
}

export type Prepared =
  | { kind: "refuse"; text: string }
  /** Said as it is: no language model may reword it. */
  | { kind: "alone"; text: string }
  /**
   * `verdict`: the headline `quickText` starts with ("Yes", "Oui"), absent when it has none.
   * `note`: a sentence the rider must get whoever phrases the answer; `quickText` already ends with it.
   * `unanswered`: `quickText` says that the code cannot answer, which must not show while a model is about to.
   */
  | { kind: "ready"; request: CoachRequest; quickText: string; verdict?: Verdict; note?: string; unanswered?: true };

/** "2 min 30 s". French counts in hours from sixty minutes on: "1 h 12 min". */
export function fmtDuration(s: number, language: Language = "en"): string {
  const t = Math.round(s);
  const rem = t % 60;
  const minutes = Math.floor(t / 60);
  // Not "1 h 40 s", which would be read as two durations (see figures.ts).
  const h = language === "fr" && (minutes % 60 > 0 || rem === 0) ? Math.floor(minutes / 60) : 0;
  const m = minutes - 60 * h;
  return [h > 0 && `${h} h`, m > 0 && `${m} min`, (rem > 0 || t < 60) && `${rem} s`].filter(Boolean).join(" ");
}

/** What the question and the context say together, read once and shared by the answers below. */
interface Situation {
  question: string;
  q: ParsedQuestion;
  ctx: AnswerContext;
  language: Language;
  fr: boolean;
  mode: Mode;
  /** Age of the last power written by the game's file, when the reading comes from it. */
  powerAgeS?: number;
  powerOk: boolean;
  hrValue?: number;
  remainingM?: number;
  /** Time to the finish, when it is known and plausible. */
  remainingS?: number;
  finishBasis?: FinishBasis;
  speedKmh?: number;
  /** The road ahead, only when the position on it can be trusted. */
  course?: CourseContext;
  finishM?: number;
  clock?: ReturnType<typeof finishClock>;
  live: LiveFacts;
  rider?: RiderFacts;
  /** The warning sign that overrides a decision to push, if any. */
  stop?: Caution;
}

/**
 * Prepares the answer: parses the question, checks the data, computes the facts.
 * Returns a refusal with its reason, an answer to give as it is, or a request for the model plus an immediate text
 * (shown right away, and kept if the server does not respond).
 */
export function prepareAnswer(question: string, ctx: AnswerContext): Prepared {
  // Read both ways: "He looks fine. Chest hurts." is two sentences, "I feel. Dizzy." is one cut in two.
  if (saysUnwell(readable(question)) || saysUnwell(readableQuestion(question))) return { kind: "alone", text: unwellText(ctx.language ?? "en") };
  const answer = answerTo(readSituation(question, ctx));
  const alone = answer.kind === "ready" && "verdict" in answer.request.facts && asksTooMuch(readableQuestion(question));
  return alone ? { kind: "alone", text: withoutVerdict(answer.quickText) } : answer;
}

/**
 * "300 watts, too much?", "will I crack at this pace?": the decision says that the power holds, so its yes or no would
 * be heard the wrong way round, and the model is asked the question the other way round.
 */
const TOO_MUCH =
  /(?<!\b(?:without|sans)\b.*)\b(?:too (?:much|hard|high|fast|strong|far|early|soon|late)|trop|blow(?:ing)? (?:me )?up|crack(?:ing)?|explos\w*|craqu\w*)\b/;
function asksTooMuch(q: string): boolean {
  // The words that ask: not "They're too strong. Do I go?", but "C'est trop, 300 watts ?".
  const asked = q.split(/[,.;:!?] /).findLast((piece) => !/^\d/.test(piece)) ?? q;
  return TOO_MUCH.test(asked) && !HOW_LONG.test(asked);
}

/** "Non : reste sous 250 W" becomes "Reste sous 250 W". */
const withoutVerdict = (text: string) => text.replace(/(?:Yes|Partly|No|Oui|Limite|Non)\s?: (.)/u, (_, first: string) => first.toUpperCase());

function answerTo(s: Situation): Prepared {
  const { ctx } = s;
  // These two can do without a power reading. Outside Zwift, though, it may never have come: the reserve, which every
  // figure of a free answer comes from, is then not known.
  const noReserve = (ctx.otherGame !== undefined || ctx.sensorsOnly === true) && ctx.power.status === "missing";
  if (s.q.intent === "unknown" && !noReserve) return answerFree(s);
  if (s.q.intent === "ahead") return answerAhead(s);
  if (!s.powerOk) {
    return refuse(s.fr ? `Pas de réponse : ${describe(ctx.power, s.language)}.` : `No answer: ${describe(ctx.power, s.language)}.`);
  }
  const powerNow = ctx.power.value ?? ctx.avg30s ?? (ctx.power.lastRaw as number);
  switch (s.q.intent) {
    case "status":
      return answerStatus(s);
    case "zone":
      return answerZone(s, powerNow);
    case "hold":
      return answerHold(s, powerNow);
    case "bridge":
    case "rival":
    case "peloton":
      return answerRivals(s, powerNow);
    default:
      return answerAttack(s, powerNow);
  }
}

function readSituation(question: string, ctx: AnswerContext): Situation {
  const language = ctx.language ?? "en";
  const mode: Mode = ctx.mode ?? "race";
  const parsed = parseQuestion(question);
  // A row clicked in the table is a question about that rider: their name ("Ben", "Rain") must not change the subject.
  const q: ParsedQuestion = {
    ...parsed,
    ...(ctx.targetRiderId !== undefined && { intent: "rival" }),
    ...(parsed.overThreshold !== undefined && { targetPower: Math.max(0, Math.round(ctx.model.cp + parsed.overThreshold)) }),
  };
  const powerAgeS = filePowerAgeS(ctx.power);
  const finish = readFinish(q, ctx, mode);
  const live = liveFactsOf(ctx, mode, finish);
  const rawRider = ctx.rider && ctx.weightKg !== undefined && ctx.weightKg > 0
    ? { ...ctx.rider, weightKg: Math.round(ctx.weightKg * 10) / 10 }
    : ctx.rider;
  const rider = rawRider ? fitRiderFacts(rawRider) : undefined;
  return {
    question,
    q,
    ctx,
    language,
    fr: language === "fr",
    mode,
    powerAgeS,
    powerOk: (ctx.power.status === "ok" && ctx.power.value !== undefined) || powerAgeS !== undefined,
    hrValue: ctx.hr?.status === "ok" ? ctx.hr.value : undefined,
    ...finish,
    live,
    rider,
    stop: stopCaution(cautions(live, rider), mode),
  };
}

type Finish = Pick<Situation, "remainingM" | "remainingS" | "finishBasis" | "speedKmh" | "course" | "finishM" | "clock">;

/** Distance and time left, and the road to the finish when the route is known. */
function readFinish(q: ParsedQuestion, ctx: AnswerContext, mode: Mode): Finish {
  // In a ride there is no finish line: only a distance the rider states in the question counts. In a race, one typed
  // earlier that no speed has moved on since is no longer the distance to go.
  const remainingM = q.remainingKm !== undefined ? q.remainingKm * 1000 : mode === "race" && !ctx.progress?.still ? ctx.progress?.remainingM : undefined;
  const speedKmh = ctx.progress?.speedKmh ?? ctx.speedKmh;
  // On a known road, the time to the finish is ridden on the profile at the highest power the rider can hold to it;
  // otherwise it is distance ÷ recent speed, and the facts say which.
  const course = trusted(ctx.course) ? ctx.course : undefined;
  const finishM = course && remainingM !== undefined && remainingM > 0 ? course.positionM + remainingM : undefined;
  const clock = course && finishM !== undefined ? finishClock(course.profile, course.positionM, finishM, course.road) : undefined;
  const rawRemainingS = clock
    ? clock(maxPowerOnCourse(ctx.model, ctx.balanceJ, clock, ctx.rider))
    : remainingM !== undefined && speedKmh !== undefined && speedKmh > 0 ? remainingM / (speedKmh / 3.6) : undefined;
  const remainingS =
    rawRemainingS !== undefined && Number.isFinite(rawRemainingS) && rawRemainingS > 0 && Math.round(rawRemainingS) <= MAX_DURATION_S
      ? rawRemainingS
      : undefined;
  const finishBasis: FinishBasis | undefined = remainingS === undefined ? undefined : clock ? "course" : "speed";
  return { remainingM, remainingS, finishBasis, speedKmh, course, finishM, clock };
}

function liveFactsOf(ctx: AnswerContext, mode: Mode, { remainingM, remainingS, finishBasis, course, finishM }: Finish): LiveFacts {
  return buildLiveFacts({
    power: ctx.power,
    hr: ctx.hr,
    cadence: ctx.cadence,
    balancePercent: (ctx.balanceJ / ctx.model.wPrime) * 100,
    balanceTrend: ctx.balanceTrend,
    avg30s: ctx.avg30s,
    avg3min: ctx.avg3min,
    avg5min: ctx.avg5min,
    hrDriftPct: ctx.hrDriftPct,
    speedKmh: ctx.speedKmh,
    elapsedS: ctx.elapsedS,
    doneM: ctx.doneM,
    remainingM: mode === "race" ? remainingM : undefined,
    remainingS: mode === "race" ? remainingS : undefined,
    finishBasis: mode === "race" ? finishBasis : undefined,
    climb: course ? nextClimb(course, mode === "race" ? finishM : undefined) : undefined,
    gradePct: ctx.gradePct,
    acceptFilePower: true,
  });
}

const refuse = (text: string): Prepared => ({ kind: "refuse", text });

function ready(s: Situation, request: CoachRequest, quickText: string, caveat?: string): Prepared {
  const { language, mode, rider, live, powerAgeS } = s;
  const context = { language, mode, ...(rider && { rider }), live };
  const aboutRider = request.kind !== "ahead" && request.kind !== "rival" && request.kind !== "peloton";
  const powerNote = powerAgeS === undefined || !aboutRider ? undefined : s.fr ? `Puissance lue il y a ${fmtDuration(powerAgeS, "fr")}.` : `Power read ${powerAgeS} s ago.`;
  const note = [caveat, powerNote].filter(Boolean).join(" ");
  const verdict = HEADLINE.test(quickText) ? headlineOf(request) : undefined;
  return { kind: "ready", request: { ...request, ...context }, quickText: note ? `${quickText} ${note}` : quickText, ...(verdict && { verdict }), ...(note && { note }) };
}

/** "About 7 min at 300 W." answers "how long?": it has a decision behind it, and no yes or no in front. */
const HEADLINE = /(?:^|\. )(?:Yes|Partly|No|Oui|Limite|Non) ?: /;

/** The headline of an answer that carries a decision. */
function headlineOf(request: CoachRequest): Verdict | undefined {
  if (request.kind === "attack" || request.kind === "hold") return request.facts.verdict;
  // "Am I in zone 2?": one zone off is a no.
  if (request.kind === "zone") return request.facts.verdict === "partial" ? "no" : request.facts.verdict;
  if (request.kind !== "bridge") return undefined;
  const v = request.facts.verdict;
  return v === "bridge" ? "go" : v === "wait" ? "partial" : "no";
}

/**
 * A decision to push (attack, bridge, hold a power). A warning sign overrides it: the code turns the verdict into
 * a no and the answer into the reason to ease off, whatever the reserve says.
 */
function push(s: Situation, request: Extract<CoachRequest, { kind: "attack" | "bridge" | "hold" }>, text: string, finishNote?: string): Prepared {
  if (!s.stop) return ready(s, request, text, finishNote);
  if (request.kind === "bridge") request.facts.verdict = "stay";
  else request.facts.verdict = "no";
  return ready(s, request, `${s.fr ? "Non :" : "No:"} ${cautionText(s.stop, s.language)}`);
}

/** A question the rules do not recognize goes to the model with every fact: it may be about anything in the ride. */
function answerFree(s: Situation): Prepared {
  const { ctx, language } = s;
  const text = cleanQuestion(withoutRiders(s.question, ctx.rivals, language));
  if (!text) return refuse(helpText(language));
  const facts = buildFreeFacts(ctx.model, {
    question: text,
    balanceJ: ctx.balanceJ,
    avg30s: s.powerOk ? ctx.avg30s : undefined,
    remainingS: s.mode === "race" ? s.remainingS : undefined,
    bests: ctx.rider,
  });
  const measure = measureAsked(s.question);
  const said = measure ? measureText(measure, s.live, language) : unansweredText(s.live, s.powerOk, language);
  return { ...ready(s, { kind: "free", facts }, withCaution(said, s.stop, language)), ...(!measure && { unanswered: true }) };
}

function answerAhead(s: Situation): Prepared {
  const { course } = s;
  const finishM = s.mode === "race" ? s.finishM : undefined;
  const powerW = s.powerOk ? effortPower(s.live) : undefined;
  const facts = course
    ? buildAheadFacts(course, {
        ...(finishM !== undefined && { finishM }),
        ...(powerW !== undefined && { powerW, easy: zoneOf(powerW, s.ctx.model.cp) === 1 }),
      })
    : undefined;
  if (!course || !facts) {
    const { otherGame, sensorsOnly } = s.ctx;
    if (otherGame) {
      return refuse(s.fr ? `Parcours inconnu : je ne connais pas ceux de ${otherGame}.` : `Road ahead unknown: I do not know the courses of ${otherGame}.`);
    }
    if (sensorsOnly) return refuse(s.fr ? "Parcours inconnu : je ne vois aucun jeu sur cet ordinateur." : "Road ahead unknown: I see no game on this computer.");
    return refuse(
      s.fr
        ? "Parcours inconnu : je n’ai pas encore de sortie ici pour en connaître le profil."
        : "Road ahead unknown: no earlier ride on this route to read its profile from.",
    );
  }
  const goesOn = s.fr ? "La montée continue après, mais je ne connais pas la suite." : "The known road stops there, the climb goes on.";
  return ready(s, { kind: "ahead", facts }, aheadText(facts, s.language), climbGoesOn(course, finishM) ? goesOn : undefined);
}

function answerStatus(s: Situation): Prepared {
  const { ctx, language } = s;
  const facts = buildStatusFacts({ ...ctx, hr: s.hrValue, remainingS: s.mode === "race" ? s.remainingS : undefined, bests: ctx.rider });
  return ready(s, { kind: "status", facts }, withCaution(statusText(facts, language), s.stop, language) + hrLost(s.live, language));
}

/** "Am I above threshold?" is not "am I at threshold?": a yes or a no would answer the second. The zone alone tells both. */
const BESIDE_ZONE = /\b(?:above|over|below|under|past|(?:au|en)[- ]dess(?:us|ous)|sous|depass\w*) (?:(?:my|the|du|de|mon|ma|le|la) ){0,2}(?:zone|z ?\d|threshold|seuil|tempo|endurance)\b/;

function answerZone(s: Situation, powerNow: number): Prepared {
  if (!s.rider) return refuse(s.fr ? "Pas de réponse : je n’ai pas ton profil." : "No answer: profile unavailable.");
  const asked = BESIDE_ZONE.test(readableQuestion(s.question)) ? undefined : s.q.zone;
  const facts = decideZone(effortPower(s.live) ?? powerNow, s.rider.cpW, asked);
  return ready(s, { kind: "zone", facts }, withCaution(zoneText(facts, s.language), s.stop, s.language));
}

/** "How long can I hold this?" asks for a time, "can I hold this?" for a yes or a no. */
const HOW_LONG = /\b(?:how|when|what point|long(?:er|temps)?|combien|quand|jusqu'ou)\b/;

function answerHold(s: Situation, powerNow: number): Prepared {
  const { ctx, q } = s;
  const current = ctx.avg30s ?? powerNow;
  const top = q.toTop && s.course ? topClock(s.course) : undefined;
  const durationS = q.durationS ?? top?.(maxPowerOnCourse(ctx.model, ctx.balanceJ, top, ctx.rider));
  const pace = q.targetPower === undefined && (durationS !== undefined || q.horizon);
  // With a finish to reach, the yes or no is about it: the same answer as "can I hold 320 W?".
  if (!pace && !q.toTop && s.remainingS !== undefined && !HOW_LONG.test(readableQuestion(s.question))) {
    return answerAttack({ ...s, q: { ...q, targetPower: q.targetPower ?? current } }, powerNow);
  }
  const facts = pace
    ? decideHorizon(ctx.model, ctx.balanceJ, current, durationS ?? s.remainingS ?? RIDE_HORIZON_S, durationS === undefined, ctx.rider)
    : decideHold(ctx.model, ctx.balanceJ, q.targetPower ?? current, q.targetPower === undefined, ctx.rider);
  if (pace && q.horizon) return push(s, { kind: "hold", facts }, paceText(facts, spanOf(facts, s), s.language));
  const asksTime = !pace && HOW_LONG.test(readableQuestion(s.question));
  return push(s, { kind: "hold", facts }, (asksTime ? timeText : holdText)(facts, s.language, s.live.balancePercent));
}

/** What a power to hold is for: the finish when the time is the one left to it, else the duration, exact only when asked. */
function spanOf({ durationS = 0, durationAssumed }: HoldFacts, { q, fr, remainingS }: Situation): string {
  if (durationAssumed && remainingS !== undefined && durationS === Math.max(1, Math.round(remainingS))) return fr ? "jusqu’à l’arrivée" : "to the finish";
  const span = q.durationS !== undefined || durationAssumed ? fmtDuration(durationS, fr ? "fr" : "en") : aboutTime(durationS, fr);
  return fr ? `sur ${span}` : `for ${span}`;
}

/** Questions about the other riders: they all need fresh rider data. */
function answerRivals(s: Situation, powerNow: number): Prepared {
  const { rivals, nowMs, otherGame, sensorsOnly } = s.ctx;
  if (otherGame) {
    return refuse(s.fr ? `Pas de réponse : je ne vois pas les autres coureurs dans ${otherGame}.` : `No answer: I cannot see the other riders in ${otherGame}.`);
  }
  if (sensorsOnly) {
    return refuse(
      s.fr
        ? "Pas de réponse : je ne vois aucun jeu sur cet ordinateur, donc pas les autres coureurs."
        : "No answer: I see no game on this computer, so no other riders either.",
    );
  }
  const now = nowMs ?? Date.now();
  if (!rivals || now - rivals.updatedAtMs > RIVALS_STALE_MS) {
    return refuse(
      s.fr
        ? "Pas de réponse : je ne vois pas les autres coureurs. Je ne les lis que dans Zwift, avec Sauce for Zwift ouvert et activé dans les réglages."
        : "No answer: I cannot see the other riders. I read them in Zwift only, with Sauce for Zwift running and enabled in Settings.",
    );
  }
  if (s.q.intent === "peloton") return answerPeloton(s, rivals);
  if (s.q.intent === "bridge") return answerBridge(s, rivals, powerNow);
  return answerRival(s, rivals);
}

function answerPeloton(s: Situation, rivals: RivalsSnapshot): Prepared {
  const { ctx } = s;
  if (rivals.nearby.length === 0) {
    return refuse(s.fr ? "Aucun autre coureur détecté autour de toi pour le moment." : "No other riders detected around you yet.");
  }
  const facts = assessPelotonForm({
    nearby: rivals.nearby,
    myCpW: ctx.model.cp,
    myWeightKg: ctx.weightKg,
    balancePercent: (ctx.balanceJ / ctx.model.wPrime) * 100,
  });
  return ready(s, { kind: "peloton", facts }, pelotonText(facts, s.language));
}

function answerBridge(s: Situation, rivals: RivalsSnapshot, powerNow: number): Prepared {
  const { ctx } = s;
  const ahead = clusterRivals(rivals.nearby).groupAhead;
  if (!ahead) {
    return refuse(
      s.fr
        ? "Aucun groupe détecté devant pour le moment : tu es en tête ou déjà dans le groupe."
        : "No group detected ahead yet: you're already at the front or in the group.",
    );
  }
  const facts = assessBridge({
    model: ctx.model,
    balanceJ: ctx.balanceJ,
    currentPowerW: ctx.avg30s ?? powerNow,
    speedKmh: s.speedKmh,
    gapS: ahead.gapS,
    groupSize: ahead.size,
    groupAheadPowerW: ahead.avgPowerW,
    groupAheadSpeedKmh: ahead.speedKmh,
    remainingS: s.remainingS,
    hr: s.hrValue,
    bests: ctx.rider,
  });
  return push(s, { kind: "bridge", facts }, bridgeText(facts, s.language));
}

const BEHIND = /\b(?:behind|(?:on|in) my (?:wheel|tail)|(?:chasing|following) me|derri[eè]re|dans ma roue|me (?:suit|colle|chasse|poursuit|rattrape))\b/iu;
const IN_FRONT = /\b(?:ahead|in front|devant)\b/i;

/** The rider clicked in the table, else the one named in the question, else the closest one on the side asked about: ahead, unless told. */
function answerRival(s: Situation, rivals: RivalsSnapshot): Prepared {
  const { ctx, language } = s;
  const behind = BEHIND.test(s.question) && !IN_FRONT.test(s.question);
  const { closestAhead, closestBehind } = clusterRivals(rivals.nearby);
  const target =
    (ctx.targetRiderId ? rivals.nearby.find((r) => r.id === ctx.targetRiderId) : undefined) ??
    riderNamed(s.question, rivals.nearby) ??
    (behind ? closestBehind : closestAhead);
  if (!target && behind) return refuse(s.fr ? "Aucun coureur détecté derrière toi." : "No rider detected behind you.");
  if (!target) return refuse(s.fr ? "Aucun coureur détecté juste devant toi." : "No rider detected just ahead of you.");
  const facts = assessRival({ rider: target, myCpW: ctx.model.cp, myWeightKg: ctx.weightKg, language });
  return ready(s, { kind: "rival", facts }, rivalText(facts, language));
}

function answerAttack(s: Situation, powerNow: number): Prepared {
  const { ctx, q, remainingM, speedKmh, clock } = s;
  const base = ctx.avg30s ?? powerNow;
  const defaultW = Math.max(base + (ctx.defaultDeltaW ?? DEFAULT_ATTACK_DELTA_W), MIN_ATTACK_OF_CP * ctx.model.cp);
  const targetPower = Math.max(0, Math.round(q.targetPower ?? (q.deltaPower === undefined ? defaultW : base + q.deltaPower)));

  const topS = q.toTop && s.course ? topClock(s.course)?.(targetPower) : undefined;
  const durationS = q.durationS ?? (topS && Math.min(Math.max(1, Math.round(topS)), MAX_DURATION_S));
  if (durationS !== undefined) return answerTimedAttack(s, targetPower, durationS);

  // Nothing to attack to: a ride has no finish, the top of an unknown climb is not the finish, and without the distance
  // left or a speed nobody knows how far it is. "Can I attack?" becomes "how long can I hold that power?".
  if (q.toTop || remainingM === undefined || remainingM <= 0 || (!clock && !(speedKmh !== undefined && speedKmh > 0))) {
    const facts = decideHold(ctx.model, ctx.balanceJ, targetPower, false, ctx.rider);
    return push(s, { kind: "hold", facts }, holdText(facts, s.language, s.live.balancePercent), q.toTop ? undefined : finishLeftOut(s));
  }
  const facts = decide(
    ctx.model,
    { powerNow, hr: s.hrValue, speedKmh: speedKmh ?? 0, distanceRemainingM: remainingM, balanceJ: ctx.balanceJ },
    targetPower,
    clock,
    ctx.rider,
  );
  facts.balancePercent = boundedBalance(facts.balancePercent);
  facts.attackSeconds = Math.min(Math.round(facts.attackSeconds), MAX_DURATION_S);
  facts.remainingS = Math.min(facts.remainingS, MAX_DURATION_S);
  return push(s, { kind: "attack", facts }, attackText(facts, s.language));
}

/** Said after an answer that could not count the finish; undefined when there is none, or none left. */
function finishLeftOut({ ctx, mode, fr, remainingM }: Situation): string | undefined {
  if (remainingM === undefined ? mode === "ride" : remainingM <= 0) return undefined;
  const distanceKnown = remainingM !== undefined || ctx.progress?.still === true;
  if (fr) return `Sans ${distanceKnown ? "ta vitesse" : "la distance restante"}, je ne tiens pas compte de l’arrivée.`;
  return `Without your ${distanceKnown ? "speed" : "distance to go"}, this ignores the finish.`;
}

/** "Can I do 300 W for 2 minutes?": judged over that duration, finish known or not. */
function answerTimedAttack(s: Situation, targetPower: number, durationS: number): Prepared {
  const { ctx, remainingS, finishBasis } = s;
  const facts = decideForDuration(ctx.model, { balanceJ: ctx.balanceJ, hr: s.hrValue, remainingS }, targetPower, durationS, ctx.rider);
  facts.balancePercent = boundedBalance(facts.balancePercent);
  facts.attackSeconds = Math.round(facts.attackSeconds);
  if (remainingS !== undefined && finishBasis) facts.finishBasis = finishBasis;
  return push(s, { kind: "attack", facts }, attackText(facts, s.language));
}

function helpText(language: Language): string {
  return language === "fr"
    ? "Demande-moi : « je peux attaquer ? », « où j’en suis ? », « je reste ou je fais la jonction ? », « le coureur de devant est fort ? »."
    : "I can answer “can I attack?”, “how am I doing?”, “should I bridge?” and “how strong is the rider ahead?”.";
}

const CAUTION_SENTENCE: Record<Caution, Record<Language, string>> = {
  "hr-high-for-power": {
    en: "heart rate too high for this power, ease off and drink.",
    fr: "cardio trop haut pour ces watts, lève le pied et bois.",
  },
  "hr-near-max": { en: "heart rate at your highest, ease off.", fr: "cardio à ton maximum, lève le pied." },
  "cardiac-drift": { en: "heart rate drifting up, drink and ease off a little.", fr: "le cardio dérive, bois et lève un peu le pied." },
};

export function cautionText(caution: Caution, language: Language = "en"): string {
  return CAUTION_SENTENCE[caution][language];
}

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** Puts the reason to ease off first, for answers without a verdict headline. */
function withCaution(text: string, caution: Caution | undefined, language: Language): string {
  return caution ? `${capitalize(cautionText(caution, language))} ${text}` : text;
}

/** Without a heart rate no warning sign can show: an answer on the state of the rider says so. */
function hrLost(live: LiveFacts, language: Language): string {
  if (!live.lost?.includes("hr")) return "";
  return language === "fr" ? " Signal cardio perdu." : " Heart rate signal lost.";
}

function describe(r: Reading, language: Language): string {
  if (language === "fr") {
    if (r.status === "missing") return "aucune mesure de puissance";
    if (r.status === "stale") return `${r.onScreen ? "la puissance du jeu n’est plus lue" : "signal de puissance perdu"} depuis ${fmtDuration((r.ageMs ?? 0) / 1000, "fr")}`;
    return `puissance impossible (${Math.round(r.lastRaw ?? 0)} W)`;
  }
  if (r.status === "missing") return "no power reading";
  if (r.status === "stale") return `${r.onScreen ? "the game's power has not been read" : "power lost"} for ${fmtDuration((r.ageMs ?? 0) / 1000)}`;
  return `implausible power (${Math.round(r.lastRaw ?? 0)} W)`;
}

/** One decimal, with a decimal comma in French ("4,5 W/kg"). */
const fmtDecimal = (value: number, language: Language) => {
  const text = value.toFixed(1);
  return language === "fr" ? text.replace(".", ",") : text;
};

/** A gap in seconds, rounded by the facts: "14.4", "14,4" in French. */
const fmtGap = (gapS: number, language: Language) => (language === "fr" ? String(gapS).replace(".", ",") : String(gapS));

/** The reserve in French: below zero, the word says it before the figure. */
const reserveFr = (percent: number) => (percent > 0 ? `Réserve à ${percent} %` : `Réserve vide${percent < 0 ? ` (${percent} %)` : ""}`);

/**
 * Immediate text, written by the code, decision first.
 * The verdict headline ("Yes", "Oui") is one word before ": ", which the race screen relies on.
 */
export function attackText(f: CoachFacts, language: Language = "en"): string {
  if (language === "fr") {
    if (f.verdict === "go") {
      if (f.targetDurationS !== undefined) return `Oui : tu peux tenir ${f.targetPower} W pendant ${fmtDuration(f.targetDurationS, "fr")}.`;
      return `Oui : tu peux tenir ${f.targetPower} W jusqu’à l’arrivée.`;
    }
    if (f.verdict === "partial") {
      return `Limite : ${f.targetPower} W pendant ${fmtDuration(f.attackSeconds, "fr")} maximum.`;
    }
    if (f.targetDurationS !== undefined) {
      return `Non : ${f.targetPower} W pendant ${fmtDuration(f.targetDurationS, "fr")}, c’est trop (${f.maxPowerToFinish} W max${withoutFinish(f) ? "" : " jusqu’à l’arrivée"}).`;
    }
    return `Non : reste sous ${f.maxPowerToFinish} W jusqu’à l’arrivée.`;
  }
  if (f.verdict === "go") {
    if (f.targetDurationS !== undefined) return `Yes: you can hold ${f.targetPower} W for ${fmtDuration(f.targetDurationS)}.`;
    return `Yes: you can hold ${f.targetPower} W to the finish.`;
  }
  if (f.verdict === "partial") {
    return `Partly: ${f.targetPower} W for ${fmtDuration(f.attackSeconds)} at most.`;
  }
  if (f.targetDurationS !== undefined) {
    return `No: ${f.targetPower} W for ${fmtDuration(f.targetDurationS)} is too much (${f.maxPowerToFinish} W max${withoutFinish(f) ? "" : " to the finish"}).`;
  }
  return `No: stay under ${f.maxPowerToFinish} W to the finish.`;
}

export function statusText(f: StatusFacts, language: Language = "en"): string {
  if (language === "fr") {
    const finish = f.maxPowerToFinish !== undefined ? ` ${f.maxPowerToFinish} W max jusqu’à l’arrivée.` : "";
    return `${reserveFr(f.balancePercent)}.${finish}`;
  }
  const finish = f.maxPowerToFinish !== undefined ? ` ${f.maxPowerToFinish} W max to the finish.` : "";
  return `Reserve ${f.balancePercent}%.${finish}`;
}

/** A time as people say it, no more exact than what is known of it: "45 s", "2 and a half minutes", "7 min", "65 min". */
function aboutTime(s: number, fr: boolean): string {
  if (s < 57.5) return `${Math.round(s / 5) * 5} s`;
  if (s < 300) {
    const halves = Math.round(s / 30);
    const min = Math.floor(halves / 2);
    if (halves % 2 === 0) return `${min} min`;
    return fr ? `${min} min et demie` : min === 1 ? "a minute and a half" : `${min} and a half minutes`;
  }
  const step = s < 1200 ? 1 : 5;
  const min = Math.round(s / 60 / step) * step;
  return fr ? fmtDuration(min * 60, "fr") : `${min} min`;
}

/** "How long can I hold this?": the time first. When the power cannot be held at all, there is none to give: it is a no. */
export function timeText(f: HoldFacts, language: Language = "en", balancePercent = 0): string {
  const fr = language === "fr";
  if (f.holdS === undefined) return fr ? `Longtemps : ${f.powerW} W ne vident pas ta réserve.` : `A long time: ${f.powerW} W doesn't drain your reserve.`;
  if (f.holdS === 0) return holdText(f, language, balancePercent);
  const easeOff = f.verdict === "no" && f.current ? (fr ? ", lève le pied" : ", ease off") : "";
  if (f.holdS < 10) return fr ? `Quelques secondes à ${f.powerW} W${easeOff}.` : `A few seconds at ${f.powerW} W${easeOff}.`;
  const time = aboutTime(f.holdS, fr);
  return fr ? `Environ ${time} à ${f.powerW} W${easeOff}.` : `About ${time} at ${f.powerW} W${easeOff}.`;
}

/** "How hard can I go?": the power first, then what it is for. */
export function paceText(f: HoldFacts, span: string, language: Language = "en"): string {
  const over = f.verdict !== "go";
  if (language === "fr") return `${f.maxPowerW} W maximum ${span}${over ? ", lève le pied" : ""}.`;
  return `${f.maxPowerW} W at most ${span}${over ? ", ease off" : ""}.`;
}

export function holdText(f: HoldFacts, language: Language = "en", balancePercent = 0): string {
  const fr = language === "fr";
  if (f.maxPowerW !== undefined && f.durationS !== undefined) {
    const span = fmtDuration(f.durationS, language);
    if (fr) {
      if (f.verdict === "go") return `Oui : jusqu’à ${f.maxPowerW} W sur ${span}, tu es à ${f.powerW} W.`;
      if (f.verdict === "partial") return `Limite : lève un peu le pied, ${f.maxPowerW} W max sur ${span} (tu es à ${f.powerW} W).`;
      return `Non : ${f.powerW} W, c’est trop, ${f.maxPowerW} W max sur ${span}.`;
    }
    if (f.verdict === "go") return `Yes: up to ${f.maxPowerW} W for ${span}, you're at ${f.powerW} W.`;
    if (f.verdict === "partial") return `Partly: ${f.maxPowerW} W max for ${span}, ease off a little from ${f.powerW} W.`;
    return `No: ${f.powerW} W is too much, ${f.maxPowerW} W max for ${span}.`;
  }
  if (f.holdS === undefined) {
    return fr ? `Oui : à ${f.powerW} W, ta réserve ne se vide pas.` : `Yes: ${f.powerW} W doesn't drain your reserve.`;
  }
  // Under half a second left: there is no duration to give. With some reserve, the power is above the best sprint.
  if (f.holdS === 0 && balancePercent > 0) {
    return fr ? `Non : ${f.powerW} W, c’est trop.` : `No: ${f.powerW} W is more than you can hold.`;
  }
  if (f.holdS === 0) return fr ? "Non : ta réserve est vide, lève le pied." : "No: your reserve is empty, ease off.";
  // Never "it empties your reserve": the best efforts end a sprint well before the reserve is empty.
  const span = fmtDuration(f.holdS, language);
  if (fr) {
    if (f.verdict === "go") return `Oui : tu peux tenir ${f.powerW} W pendant ${span} environ.`;
    if (f.verdict === "partial") return `Limite : ${f.powerW} W pendant ${span} maximum.`;
    return `Non : ${f.powerW} W pendant ${span} maximum.`;
  }
  if (f.verdict === "go") return `Yes: ${f.powerW} W for about ${span}.`;
  if (f.verdict === "partial") return `Partly: ${f.powerW} W for ${span} at most.`;
  return `No: ${f.powerW} W for ${span} at most.`;
}

export function zoneText(f: ZoneFacts, language: Language = "en"): string {
  const fr = language === "fr";
  const here = fr ? `tu es en zone ${f.zone} (${zoneName(f.zone, "fr")}), à ${f.powerW} W` : `zone ${f.zone} (${zoneName(f.zone)}) at ${f.powerW} W`;
  if (f.targetZone === undefined || !f.verdict) return `${capitalize(here)}.`;
  if (f.verdict === "go") return fr ? `Oui : ${here}.` : `Yes: ${here}.`;
  if (fr) {
    // Zone 1 starts at 0 W: only its top is worth saying.
    const range = f.targetToW === undefined ? `plus de ${f.targetFromW} W` : f.targetFromW === 0 ? `jusqu’à ${f.targetToW} W` : `${f.targetFromW}–${f.targetToW} W`;
    return `Non : ${here}. La zone ${f.targetZone}, c’est ${range}.`;
  }
  const range = f.targetToW !== undefined ? `${f.targetFromW}–${f.targetToW} W` : `over ${f.targetFromW} W`;
  return `No: ${here}, zone ${f.targetZone} is ${range}.`;
}

/** A free question about something else than a figure of the ride: said as it is, with the reserve, never as an answer. */
export function unansweredText(live: LiveFacts, powerOk: boolean, language: Language = "en"): string {
  const fr = language === "fr";
  const cannot = fr ? "Je ne peux pas répondre à ça sans modèle d’IA." : "I can't answer that without an AI model.";
  // The reserve stands still since the last watts.
  if (live.lost?.includes("power")) {
    return `${cannot} ${fr ? `Signal de puissance perdu : réserve figée à ${live.balancePercent} %.` : `Power signal lost: reserve frozen at ${live.balancePercent}%.`}`;
  }
  if (!powerOk) return cannot;
  return `${cannot} ${fr ? `${reserveFr(live.balancePercent)}.` : `Reserve ${live.balancePercent}%.`}`;
}

const MEASURE_NAMES: Record<Measure, Record<Language, string>> = {
  hr: { en: "heart rate", fr: "ton cardio" },
  cadence: { en: "cadence", fr: "ta cadence" },
  speed: { en: "speed", fr: "ta vitesse" },
  power: { en: "power", fr: "ta puissance" },
  toGo: { en: "distance to go", fr: "la distance restante" },
  done: { en: "distance so far", fr: "la distance parcourue" },
  timeLeft: { en: "time to the finish", fr: "le temps jusqu’à l’arrivée" },
  elapsed: { en: "ride time", fr: "ton temps de selle" },
};

/** The figure asked for, or that it is lost or not known. */
export function measureText(measure: Measure, live: LiveFacts, language: Language = "en"): string {
  const fr = language === "fr";
  if (measure === "power" && live.lost?.includes("power")) return fr ? "Signal de puissance perdu." : "Power signal lost.";
  if (measure === "hr" && live.lost?.includes("hr")) return fr ? "Signal cardio perdu." : "Heart rate signal lost.";
  if (measure === "cadence" && live.lost?.includes("cadence")) return fr ? "Signal de cadence perdu." : "Cadence signal lost.";
  const km = (value: number) => fmtDecimal(value, language).replace(/[.,]0$/, "");
  const watts = live.powerW ?? live.avg30sW;
  const said: Record<Measure, string | undefined> = {
    hr: live.hr === undefined ? undefined : fr ? `Cardio à ${live.hr} bpm.` : `Heart rate ${live.hr} bpm.`,
    cadence: live.cadenceRpm === undefined ? undefined : fr ? `Cadence à ${live.cadenceRpm} tr/min.` : `Cadence ${live.cadenceRpm} rpm.`,
    speed: live.speedKmh === undefined ? undefined : fr ? `Vitesse ${km(live.speedKmh)} km/h.` : `Speed ${km(live.speedKmh)} km/h.`,
    power: watts === undefined ? undefined : fr ? `Tu es à ${watts} W.` : `You're at ${watts} W.`,
    toGo: live.remainingKm === undefined ? undefined : fr ? `Il reste ${km(live.remainingKm)} km.` : `${km(live.remainingKm)} km to go.`,
    done: live.doneKm === undefined ? undefined : fr ? `Tu as fait ${km(live.doneKm)} km.` : `You've done ${km(live.doneKm)} km.`,
    timeLeft: live.remainingS === undefined || live.remainingS < 10 ? undefined : fr ? `Environ ${aboutTime(live.remainingS, fr)} jusqu’à l’arrivée.` : `About ${aboutTime(live.remainingS, fr)} to the finish.`,
    elapsed: live.elapsedS === undefined ? undefined : fr ? `Tu roules depuis ${fmtElapsed(live.elapsedS, language)}.` : `You've been riding for ${fmtElapsed(live.elapsedS, language)}.`,
  };
  if (said[measure] !== undefined) return said[measure];
  const name = MEASURE_NAMES[measure][language];
  return fr ? `Je ne connais pas ${name}.` : `I don't know your ${name}.`;
}

/** Time on the bike, to the minute: "45 s", "30 min", "1 h 12" (said "1 hour 12 minutes"), "1 h 12 min" in French. */
function fmtElapsed(s: number, language: Language): string {
  const min = Math.floor(s / 60);
  if (min < 1) return fmtDuration(Math.max(1, s), language);
  if (language === "fr") return fmtDuration(min * 60, "fr");
  return min < 60 ? `${min} min` : min % 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}` : `${min / 60} h`;
}

/** "Climb in 2.1 km: 1.4 km at 4.2%, about 4 min." The first feature ahead, or the finish, or a quiet road. */
export function aheadText(f: AheadFacts, language: Language = "en"): string {
  const fr = language === "fr";
  const short = (v: number) => fmtDecimal(v, language).replace(/[.,]0$/, "");
  /** French says metres under a kilometre. */
  const km = (v: number) => (fr && v < 1 ? `${Math.round(v * 1000)} m` : `${short(v)} km`);
  const first = f.features[0];
  if (!first) {
    if (f.finishInKm !== undefined) {
      return fr ? `Rien de raide jusqu’à l’arrivée, dans ${km(f.finishInKm)}.` : `Nothing steep before the finish, ${km(f.finishInKm)} away.`;
    }
    if (!fr) return `Nothing steep in the next ${km(f.withinKm)}.`;
    // Not "les 1,5 prochains km".
    return `Rien de raide sur ${f.withinKm < 2 ? km(f.withinKm) : `les ${short(f.withinKm)} prochains km`}.`;
  }
  const grade = `${short(Math.abs(first.gradePct))}${fr ? " %" : "%"}`;
  const time = first.estS !== undefined ? `, ${fr ? "environ" : "about"} ${fmtDuration(first.estS, language)}` : "";
  const what = first.kind === "climb" ? (fr ? "Montée" : "Climb") : fr ? "Descente" : "Descent";
  // Underway, the length is what is left of it.
  const where =
    first.inKm < 0.1
      ? fr ? `${what} en cours : encore` : `${first.kind === "climb" ? "On a climb" : "On a descent"}:`
      : fr ? `${what} dans ${km(first.inKm)} :` : `${what} in ${km(first.inKm)}:`;
  return `${where} ${km(first.lengthKm)} ${fr ? "à" : "at"} ${grade}${time}.`;
}

export function bridgeText(f: BridgeFacts, language: Language = "en"): string {
  const gap = fmtGap(f.gapS, language);
  // The reserve would last: it is the rider's best short efforts that say no.
  const tooHard = f.afterBridgeBalancePercent >= 10;
  if (language === "fr") {
    if (f.verdict === "bridge") {
      return `Oui : fais la jonction à ${f.bridgePowerW} W pendant ${fmtDuration(f.bridgeSeconds, "fr")} (${gap} s d’écart), il te restera ${f.afterBridgeBalancePercent} % de réserve.`;
    }
    if (f.verdict === "wait") {
      return `Limite : attends un meilleur moment, boucher ${gap} s demande ${f.bridgePowerW} W pendant ${fmtDuration(f.bridgeSeconds, "fr")}.`;
    }
    if (noRoadLeft(f)) return `Non : reste dans ton groupe, il ne reste pas assez de route pour boucher ${gap} s.`;
    if (tooHard) return `Non : reste dans ton groupe, boucher ${gap} s à ${f.bridgePowerW} W pendant ${fmtDuration(f.bridgeSeconds, "fr")}, c’est trop.`;
    return `Non : reste dans ton groupe, boucher ${gap} s à ${f.bridgePowerW} W viderait ta réserve.`;
  }
  if (f.verdict === "bridge") {
    return `Yes: bridge at ${f.bridgePowerW} W for ${fmtDuration(f.bridgeSeconds)} (a gap of ${gap} s), you'll keep ${f.afterBridgeBalancePercent}% reserve.`;
  }
  if (f.verdict === "wait") {
    return `Partly: bridging (a gap of ${gap} s) would take ${f.bridgePowerW} W for ${fmtDuration(f.bridgeSeconds)}, wait for a better moment.`;
  }
  if (noRoadLeft(f)) return `No: stay in your group, there is not enough road left to close ${gap} s.`;
  if (tooHard) return `No: stay in your group, closing ${gap} s at ${f.bridgePowerW} W for ${fmtDuration(f.bridgeSeconds)} is more than you can hold.`;
  return `No: stay in your group, closing ${gap} s at ${f.bridgePowerW} W would empty your reserve.`;
}

export function rivalText(f: RivalFacts, language: Language = "en"): string {
  const fr = language === "fr";
  const levelText =
    f.level === "stronger" ? (fr ? "Plus fort que toi" : "Stronger than your threshold")
    : f.level === "weaker" ? (fr ? "À ta portée" : "Within your reach")
    : f.level === "similar" ? (fr ? "Niveau proche du tien" : "Close to your level")
    : fr ? "Niveau incertain" : "Level unclear";
  const details = [
    f.livePowerW !== undefined ? `${f.livePowerW} W` : undefined,
    f.liveWkg !== undefined ? `${fmtDecimal(f.liveWkg, language)} W/kg` : undefined,
    f.liveHr !== undefined ? `${f.liveHr} bpm` : undefined,
    f.category ? `cat. ${f.category}` : undefined,
  ].filter(Boolean);
  const gap = fr && f.gapS === 0 ? "à ta hauteur" : `${f.gapS >= 0 ? "+" : ""}${fmtGap(f.gapS, language)} s`;
  return `${levelText} (${gap}${details.length ? ` · ${details.join(", ")}` : ""}).`;
}

export function pelotonText(f: PelotonFormFacts, language: Language = "en"): string {
  const several = f.nearbyCount > 1;
  const wkg = f.strongestWkg !== undefined ? `${fmtDecimal(f.strongestWkg, language)} W/kg` : undefined;
  if (language === "fr") {
    // One rider has no average, and is not the strongest of anyone.
    const parts = [several ? `${f.nearbyCount} coureurs proches` : "1 coureur proche"];
    if (f.avgGroupPowerW !== undefined) parts.push(`${f.avgGroupPowerW} W${several ? " de moyenne" : ""}`);
    if (wkg) parts.push(`${several ? "le plus fort à " : ""}${wkg}${f.strongestCategory ? ` (cat. ${f.strongestCategory})` : ""}`);
    if (f.fatiguedCount > 0) parts.push(several ? `${f.fatiguedCount} dans le rouge` : "dans le rouge");
    return `${parts.join(" · ")}.`;
  }
  const parts = [`${f.nearbyCount} rider${several ? "s" : ""} around`];
  if (f.avgGroupPowerW !== undefined) parts.push(`pace ${f.avgGroupPowerW} W`);
  if (wkg) parts.push(`strongest at ${wkg}${f.strongestCategory ? ` (${f.strongestCategory})` : ""}`);
  if (f.fatiguedCount > 0) parts.push(`${f.fatiguedCount} in the red`);
  return `${parts.join(" · ")}.`;
}
