import { describe, expect, it } from "vitest";
import { t } from "../app/shared/i18n";
import type { AheadFacts } from "../src/coach/ahead";
import { aheadText, attackText, bridgeText, cautionText, fmtDuration, holdText, measureText, paceText, pelotonText, prepareAnswer, rivalText, statusText, timeText, unansweredText, zoneText } from "../src/coach/answer";
import type { CoachFacts } from "../src/coach/decide";
import type { HoldFacts } from "../src/coach/hold";
import { decideZone, type LiveFacts } from "../src/coach/live";
import { spellNumbers } from "../src/coach/numberWords";
import { parseQuestion } from "../src/coach/questions";
import { toSpokenText } from "../src/coach/spoken";
import type { BridgeFacts } from "../src/rivals/assessBridge";
import type { PelotonFormFacts } from "../src/rivals/assessPelotonForm";
import type { RivalFacts } from "../src/rivals/assessRival";
import { expectGoodFrench } from "./fixtures/goodFrench";

/** The values where French grammar breaks: none, one, a decimal under two, the odd ones, an hour. */
const COUNTS = [0, 1, 2, 21, 71, 80, 81, 91, 100, 101, 200, 201, 1000];
const SECONDS = [1, 2, 21, 59, 60, 61, 75, 120, 121, 3599, 3600, 3601, 3640, 3660, 4320, 5400, 7265];
const GAPS = [0.1, 0.8, 1, 1.5, 2, 8.4, 21, 60, 90.5];
const KM = [0.1, 0.8, 1, 1.1, 1.5, 2, 2.1, 21];
const PERCENTS = [-35, -1, 0, 1, 2, 21, 80, 81, 91, 100];

/** The facts of a normal moment, then the same with one value changed at a time. */
function around<F extends object>(facts: F, values: { [K in keyof F]?: readonly F[K][] }): F[] {
  return [facts, ...Object.entries(values).flatMap(([key, list]) => (list as unknown[]).map((value) => ({ ...facts, [key]: value })))];
}

const attack: CoachFacts = { verdict: "go", targetPower: 320, attackSeconds: 120, remainingS: 600, balancePercent: 60, maxPowerToFinish: 290, profileLikelyLow: false };
const hold: HoldFacts = { verdict: "go", powerW: 240, current: true };
const bridge: BridgeFacts = { verdict: "bridge", gapS: 8, groupSize: 5, bridgePowerW: 380, bridgeSeconds: 45, balancePercent: 62, afterBridgeBalancePercent: 30, profileLikelyLow: false };
const rival: RivalFacts = { riderLabel: "", gapS: 12, level: "stronger", livePowerW: 300, liveWkg: 4.5, liveHr: 171, category: "A", myCpW: 250 };
const group: PelotonFormFacts = { nearbyCount: 6, aheadCount: 2, inGroupCount: 2, behindCount: 2, strongestWkg: 4.1, strongestCategory: "A", fatiguedCount: 2, avgGroupPowerW: 250, myCpW: 250, balancePercent: 60 };
const quiet: AheadFacts = { withinKm: 10, features: [] };

const measured: LiveFacts = { balancePercent: 60, hr: 150, cadenceRpm: 90, speedKmh: 36, powerW: 240, remainingKm: 12.4, doneKm: 20, remainingS: 1200, elapsedS: 1800 };
const MEASURES = ["hr", "cadence", "speed", "power", "toGo", "done", "timeLeft", "elapsed"] as const;

const HEADLINE = { go: "Oui : ", partial: "Limite : ", no: "Non : ", bridge: "Oui : ", wait: "Limite : ", stay: "Non : " };

/** Every answer that carries a verdict, by verdict. */
const verdicts = (["go", "partial", "no", "bridge", "wait", "stay"] as const).map((verdict) => {
  if (verdict === "bridge" || verdict === "wait" || verdict === "stay") {
    const facts = around<BridgeFacts>({ ...bridge, verdict }, { gapS: GAPS, bridgePowerW: COUNTS, bridgeSeconds: SECONDS, afterBridgeBalancePercent: [-20, 10, 80, 81] });
    return { verdict, texts: facts.map((f) => bridgeText(f, "fr")) };
  }
  return {
    verdict,
    texts: [
      ...around<CoachFacts>({ ...attack, verdict }, { targetPower: COUNTS, maxPowerToFinish: COUNTS, attackSeconds: SECONDS, targetDurationS: SECONDS }).map((f) => attackText(f, "fr")),
      ...around<HoldFacts>({ ...hold, verdict, maxPowerW: 263, durationS: 1200 }, { powerW: COUNTS, maxPowerW: COUNTS, durationS: SECONDS }).map((f) => holdText(f, "fr")),
      ...around<HoldFacts>({ ...hold, verdict, holdS: 160 }, { powerW: COUNTS, holdS: SECONDS }).map((f) => holdText(f, "fr")),
    ],
  };
});

const zones = [1, 2, 3, 4, 5, 6].flatMap((target) => [undefined, target].flatMap((asked) => [0, 1, 100, 160, 200, 250, 280, 400].map((watts) => decideZone(watts, 250, asked))));

/** The answers without a verdict. */
const others = [
  ...PERCENTS.map((balancePercent) => statusText({ balancePercent, cp: 250, profileLikelyLow: false }, "fr")),
  ...COUNTS.map((maxPowerToFinish) => statusText({ balancePercent: 62, cp: 250, profileLikelyLow: false, maxPowerToFinish }, "fr")),
  ...COUNTS.map((powerW) => holdText({ ...hold, powerW }, "fr")),
  ...[0, 60].map((reserve) => holdText({ ...hold, verdict: "no", holdS: 0 }, "fr", reserve)),
  ...zones.map((f) => zoneText(f, "fr")),
  ...PERCENTS.flatMap((balancePercent) => [unansweredText({ balancePercent }, true, "fr"), unansweredText({ balancePercent, lost: ["power"] }, false, "fr"), unansweredText({ balancePercent }, false, "fr")]),
  ...(["go", "partial", "no"] as const).flatMap((verdict) => [
    ...around<HoldFacts>({ ...hold, verdict, holdS: 160 }, { powerW: COUNTS, holdS: [undefined, 0, 14, 58, 90, 150, ...SECONDS] }).map((f) => timeText(f, "fr", 60)),
    ...COUNTS.flatMap((maxPowerW) => ["jusqu’à l’arrivée", "sur 20 min"].map((span) => paceText({ ...hold, verdict, maxPowerW }, span, "fr"))),
  ]),
  ...MEASURES.flatMap((measure) =>
    [{ balancePercent: 60 }, { balancePercent: 60, lost: ["power", "hr", "cadence"] as const }, ...around<LiveFacts>(measured, { hr: COUNTS, cadenceRpm: [0, 1, 80, 91], speedKmh: [0, 1, 1.5, 36.4], powerW: COUNTS, remainingKm: KM, doneKm: [0, ...KM], remainingS: SECONDS, elapsedS: SECONDS })]
      .map((live) => measureText(measure, live as LiveFacts, "fr"))),
  ...KM.flatMap((km) => [aheadText({ ...quiet, withinKm: km }, "fr"), aheadText({ ...quiet, finishInKm: km }, "fr")]),
  ...(["climb", "descent"] as const).flatMap((kind) =>
    around({ kind, inKm: 2.1, lengthKm: 1.4, gradePct: kind === "climb" ? 4.2 : -4.2, estS: 250 }, { inKm: [0, ...KM], lengthKm: KM, gradePct: [0.4, 1, 2, 10], estS: SECONDS }).map((f) => aheadText({ ...quiet, features: [f] }, "fr"))),
  ...around(rival, { gapS: [0, ...GAPS, ...GAPS.map((s) => -s)], level: ["similar", "weaker", "unknown"], livePowerW: COUNTS, liveWkg: [0, 0.5, 1, 1.04, 2, 10], liveHr: [undefined, 80, 81, 201], category: [undefined, "A+", "B", "C", "D"] }).map((f) => rivalText(f, "fr")),
  ...[1, 2, 21, 1000].flatMap((nearbyCount) => around({ ...group, nearbyCount }, { fatiguedCount: [0, 1], avgGroupPowerW: [undefined, ...COUNTS], strongestWkg: [undefined, 0.5, 1, 1.5, 2], strongestCategory: [undefined, "A+"] }).map((f) => pelotonText(f, "fr"))),
  ...(["hr-high-for-power", "hr-near-max", "cardiac-drift"] as const).map((caution) => cautionText(caution, "fr")),
];

describe("the French sentences of the coach", () => {
  it.each(verdicts)("say $verdict with one word, first, at any figure", ({ verdict, texts }) => {
    for (const text of texts) {
      expect(text.startsWith(HEADLINE[verdict]), text).toBe(true);
      expectGoodFrench(text);
    }
  });

  it("read and sound right without a verdict, at any figure", () => {
    for (const text of others) expectGoodFrench(text);
  });

  it("carry the verdict that the window shows in large", () => {
    expect([HEADLINE.go, HEADLINE.partial, HEADLINE.no]).toEqual(["Yes", "Partly", "No"].map((word) => `${t(word, undefined, "fr")} : `));
  });

  it("count in hours from sixty minutes on", () => {
    const said = (s: number) => spellNumbers(toSpokenText(fmtDuration(s, "fr"), "fr"), "fr");
    expect([59, 60, 90, 3599].map((s) => fmtDuration(s, "fr"))).toEqual(["59 s", "1 min", "1 min 30 s", "59 min 59 s"]);
    expect([3600, 3660, 4320, 5400, 3700].map((s) => fmtDuration(s, "fr"))).toEqual(["1 h", "1 h 1 min", "1 h 12 min", "1 h 30 min", "1 h 1 min 40 s"]);
    expect([3600, 3660, 4320, 5400].map(said)).toEqual(["une heure", "une heure une minute", "une heure douze minutes", "une heure trente"]);
    // "1 h 40 s" would be read as two durations.
    expect(fmtDuration(3640, "fr")).toBe("60 min 40 s");
  });

  it("propose questions that the coach understands", () => {
    const help = prepareAnswer("@@@", { model: { cp: 250, wPrime: 20_000 }, power: { status: "ok", value: 200 }, balanceJ: 20_000, language: "fr" });
    if (help.kind !== "refuse") throw new Error("Expected the help sentence");
    expectGoodFrench(help.text);
    expect(Array.from(help.text.matchAll(/« (.+?) »/g), ([, question]) => parseQuestion(question!).intent)).toEqual(["attack", "status", "bridge", "rival"]);
  });
});
