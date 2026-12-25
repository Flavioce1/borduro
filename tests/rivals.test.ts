import { describe, expect, it } from "vitest";
import { prepareAnswer } from "../src/coach/answer";
import { buildMessage } from "../src/coach/prompt";
import { parseQuestion } from "../src/coach/questions";
import { validateCoachRequest } from "../src/coach/request";
import { assessBridge } from "../src/rivals/assessBridge";
import { assessPelotonForm } from "../src/rivals/assessPelotonForm";
import { assessRival } from "../src/rivals/assessRival";
import { countryAlpha2, countryFlag } from "../src/rivals/country";
import { clusterRivals } from "../src/rivals/groups";
import { simulateReplayRivals } from "../src/rivals/simulateReplay";
import type { NearbyRider } from "../src/rivals/types";

const nearby: NearbyRider[] = [
  { id: "1", name: "Alice", gapS: 4.0, powerW: 300, wkg: 4.5, speedKmh: 42, category: "A", ftpWkg: 4.4 },
  { id: "2", name: "Bob", gapS: 5.0, powerW: 290, wkg: 4.1, speedKmh: 42, category: "B", ftpWkg: 3.9 },
  { id: "3", name: "Claire", gapS: 14.0, powerW: 340, wkg: 5.0, speedKmh: 44, category: "A+" },
  { id: "4", name: "David", gapS: 0.5, powerW: 240, wkg: 3.4, speedKmh: 40, category: "B" },
  { id: "5", name: "Emma", gapS: -6.0, powerW: 230, wkg: 3.2, speedKmh: 39, category: "C" },
];

describe("rivals and groups (phase 4)", () => {
  it("clusters my group, the group ahead and the group behind correctly", () => {
    const c = clusterRivals(nearby);
    expect(c.currentGroup?.size).toBe(1);
    expect(c.groupAhead?.size).toBe(2);
    expect(c.groupAhead?.gapS).toBe(4.5);
    expect(c.groupAhead?.avgPowerW).toBe(295);
    expect(c.groupBehind?.size).toBe(1);
    expect(c.closestAhead?.id).toBe("1");
  });

  it("decides to bridge or stay based on the W' reserve", () => {
    const model = { cp: 260, wPrime: 22000 };
    const fresh = assessBridge({
      model,
      balanceJ: 20000,
      currentPowerW: 250,
      speedKmh: 40,
      gapS: 3.5,
      groupSize: 2,
      groupAheadPowerW: 280,
      groupAheadSpeedKmh: 41,
      remainingS: 600,
    });
    expect(fresh.verdict).toBe("bridge");
    expect(fresh.afterBridgeBalancePercent).toBeGreaterThanOrEqual(25);

    const tired = assessBridge({
      model,
      balanceJ: 2500,
      currentPowerW: 250,
      speedKmh: 40,
      gapS: 8,
      groupSize: 2,
      groupAheadPowerW: 310,
      groupAheadSpeedKmh: 42,
      remainingS: 600,
    });
    expect(tired.verdict).toBe("stay");
  });

  it("does not send the rider across at a power they never held that long", () => {
    // 100 s at 377 W, when the best minute of all the rides is 330 W: the reserve alone would allow it.
    const context = {
      model: { cp: 260, wPrime: 22_000 }, power: { status: "ok" as const, value: 250 }, avg30s: 250, balanceJ: 22_000, speedKmh: 40, nowMs: 0,
      rivals: { updatedAtMs: 0, source: "sauce" as const, nearby: [{ id: "1", name: "A", gapS: 8, powerW: 300, speedKmh: 40 }] },
    };
    const rider = { cpW: 260, wPrimeKJ: 22, best5sW: 700, best1minW: 330, profileRides: 40, weekRides: 3, weekHours: 4, weekKm: 120, monthHours: 16, monthKm: 480 };
    const said = (question: string, language: "en" | "fr", known = true) => {
      const answer = prepareAnswer(question, { ...context, language, ...(known && { rider }) });
      return answer.kind === "ready" ? answer.quickText : answer.text;
    };
    expect(said("should I bridge?", "en", false)).toMatch(/^Yes: bridge at 378 W for 1 min 40 s/);
    expect(said("can I do 378 W for 100 seconds?", "en")).toMatch(/^Partly: 378 W for \d+ s at most/);
    expect(said("should I bridge?", "en")).toBe("No: stay in your group, closing 8 s at 378 W for 1 min 40 s is more than you can hold.");
    expect(said("je saute ?", "fr")).toBe("Non : reste dans ton groupe, boucher 8 s à 378 W pendant 1 min 40 s, c'est plus que ce que tu peux tenir.");
  });

  it("does not tell the rider to wait for a better moment when the finish comes first", () => {
    const said = (remainingM: number, gapS: number, language: "en" | "fr" = "en") => {
      const answer = prepareAnswer(language === "fr" ? "je saute ?" : "should I bridge?", {
        model: { cp: 260, wPrime: 22_000 }, power: { status: "ok", value: 250 }, avg30s: 250, balanceJ: 22_000, nowMs: 0, language,
        progress: { remainingM, speedKmh: 40 },
        rivals: { updatedAtMs: 0, source: "sauce", nearby: [{ id: "1", name: "A", gapS, powerW: 270, speedKmh: 40 }] },
      });
      return answer.kind === "ready" ? answer.quickText : answer.text;
    };
    // 500 m at 40 km/h is 45 s; closing 4 s takes 53 s, closing 18 s takes 2 min 11 s.
    expect(said(500, 4)).toBe("No: stay in your group, there is not enough road left to close 4 s.");
    expect(said(500, 18)).toBe("No: stay in your group, there is not enough road left to close 18 s.");
    expect(said(500, 4, "fr")).toBe("Non : reste dans ton groupe, il ne reste pas assez de route pour boucher 4 s.");
    expect(said(5000, 4)).toMatch(/^Yes: bridge at/);
    expect(said(5000, 18)).toMatch(/^Partly: .*, wait for a better moment\.$/);
  });

  it("assesses the level of a rival ahead without exposing their personal name", () => {
    const facts = assessRival({ rider: nearby[0]!, myCpW: 250, myWeightKg: 70 });
    expect(facts.level).toBe("stronger");
    expect(facts.riderLabel).toBe("Rider ahead");
    expect(facts.category).toBe("A");
  });

  it("understands bridge and rival questions and validates the facts", () => {
    expect(parseQuestion("stay here or jump across?").intent).toBe("bridge");
    expect(parseQuestion("is the rider ahead strong?").intent).toBe("rival");

    const now = Date.now();
    const ctx = {
      model: { cp: 260, wPrime: 22000 },
      power: { status: "ok" as const, value: 245 },
      balanceJ: 19000,
      avg30s: 250,
      weightKg: 70,
      progress: { remainingM: 6000, speedKmh: 40 },
      rivals: { updatedAtMs: now, source: "sauce" as const, nearby },
      nowMs: now,
    };

    const bridge = prepareAnswer("stay here or jump across?", ctx);
    expect(bridge.kind).toBe("ready");
    if (bridge.kind !== "ready") throw new Error();
    const cleanBridge = validateCoachRequest(JSON.parse(JSON.stringify(bridge.request)));
    expect(buildMessage(cleanBridge)).toContain("Gap to the group ahead");

    const rival = prepareAnswer("is the rider ahead strong?", ctx);
    expect(rival.kind).toBe("ready");
    if (rival.kind !== "ready") throw new Error();
    const cleanRival = validateCoachRequest(JSON.parse(JSON.stringify(rival.request)));
    expect(buildMessage(cleanRival)).toContain("Public category: A");
    expect(buildMessage(cleanRival)).not.toContain("Alice");
    expect(rival.quickText).toBe("Stronger than your threshold (+4 s · 300 W, 4.5 W/kg, cat. A).");
  });

  it.each([
    ["en", "how are the others?", "I read them in Zwift only"],
    ["fr", "celui devant est-il fort ?", "Je ne les lis que dans Zwift"],
  ] as const)("says where the other riders come from when none are read (%s)", (language, question, where) => {
    const answer = prepareAnswer(question, { model: { cp: 260, wPrime: 22000 }, power: { status: "ok", value: 245 }, balanceJ: 19000, language });
    expect(answer).toMatchObject({ kind: "refuse", text: expect.stringContaining(where) as string });
  });

  it.each([
    ["is the rider behind me strong?", "-6 s"],
    ["he's on my wheel, is he tired?", "-6 s"],
    ["le mec derrière il est fort ?", "-6 s"],
    ["celui qui me suit il est cuit ?", "-6 s"],
    ["is the rider ahead strong?", "+4 s"],
    ["is he strong?", "+4 s"],
    ["how strong is Emma?", "-6 s"],
    ["is Alice stronger than the one behind?", "+4 s"],
  ])("answers %j about the rider on that side", (question, gap) => {
    const now = Date.now();
    const answerWith = (riders: NearbyRider[]) =>
      prepareAnswer(question, {
        model: { cp: 260, wPrime: 22000 },
        power: { status: "ok" as const, value: 245 },
        balanceJ: 19000,
        weightKg: 70,
        rivals: { updatedAtMs: now, source: "sauce" as const, nearby: riders },
        nowMs: now,
      });
    const answer = answerWith(nearby);
    if (answer.kind !== "ready") throw new Error(answer.text);
    expect(answer.quickText).toContain(`(${gap} `);
    expect(buildMessage(answer.request)).toContain(gap.startsWith("-") ? "Rider behind" : "Rider ahead");
    // Never the rider of the other side when there is nobody on the one asked about.
    const named = nearby.some((r) => question.includes(r.name));
    if (!named) expect(answerWith(nearby.filter((r) => r.gapS > 0 !== gap.startsWith("+"))).kind).toBe("refuse");
  });

  it("finds the closest rider behind, wheel included", () => {
    expect(clusterRivals(nearby).closestBehind?.id).toBe("5");
    expect(clusterRivals([...nearby, { id: "6", name: "Fay", gapS: -0.3 }]).closestBehind?.id).toBe("6");
    expect(clusterRivals(nearby.filter((r) => r.gapS > 0)).closestBehind).toBeUndefined();
  });

  it("answers about the rider clicked in the table, whatever their name does to the question", () => {
    const base = { model: { cp: 260, wPrime: 22000 }, power: { status: "ok" as const, value: 245 }, balanceJ: 19000, weightKg: 70, nowMs: 1000 };
    // Read as words of a question, these names make it about the reserve, about nothing known, or about the group.
    for (const firstName of ["Ben", "Rain", "Peloton", "Øyvind", "Иван"]) {
      const rivals = { updatedAtMs: 1000, source: "sauce" as const, nearby: [...nearby, { id: "6", name: firstName, firstName, gapS: 9, powerW: 333 }] };
      for (const [language, question] of [["en", `how strong is ${firstName}?`], ["fr", `quel est l'état de forme de ${firstName} ?`]] as const) {
        const answer = prepareAnswer(question, { ...base, language, rivals, targetRiderId: "6" });
        expect(answer.kind === "ready" && answer.request.kind, question).toBe("rival");
        expect(answer.kind === "ready" && answer.quickText, question).toContain("333 W");
      }
    }
  });

  it("does not take a rider without a name, shown as \"Rider\", for the one asked about", () => {
    const base = { model: { cp: 260, wPrime: 22000 }, power: { status: "ok" as const, value: 245 }, balanceJ: 19000, weightKg: 70, nowMs: 1000 };
    const said = (question: string, name: string) => {
      const rivals = { updatedAtMs: 1000, source: "sauce" as const, nearby: [{ id: "6", name, gapS: -40, powerW: 111 }, ...nearby] };
      const answer = prepareAnswer(question, { ...base, rivals });
      return answer.kind === "ready" ? answer.quickText : answer.text;
    };
    // Alice, the closest ahead, not the unnamed rider 40 s behind who comes first in the list.
    expect(said("is the rider ahead strong?", "Rider")).toContain("300 W");
    expect(said("le coureur devant est fort ?", "Coureur")).toContain("300 W");
    expect(said("How strong is Lena?", "Lena")).toContain("111 W");
  });

  it("finds the rider named by their last name, and the right one of two who share a first name", () => {
    const base = { model: { cp: 260, wPrime: 22000 }, power: { status: "ok" as const, value: 245 }, balanceJ: 19000, weightKg: 70, nowMs: 1000 };
    const rivals = {
      updatedAtMs: 1000,
      source: "sauce" as const,
      nearby: [
        { id: "1", name: "Marie Smith", firstName: "Marie", lastName: "Smith", gapS: 3, powerW: 301 },
        { id: "2", name: "Marie Dupont", firstName: "Marie", lastName: "Dupont [TBR]", gapS: 8, powerW: 302 },
        { id: "4", name: "T Lê", firstName: "T", lastName: "Lê", gapS: -30, powerW: 304 },
        { id: "3", name: "Neil Strong", firstName: "Neil", lastName: "Strong", gapS: -20, powerW: 303 },
      ],
    };
    const said = (question: string) => {
      const answer = prepareAnswer(question, { ...base, rivals });
      return answer.kind === "ready" ? answer.quickText : answer.text;
    };
    expect(said("Is Dupont strong?")).toContain("302 W");
    expect(said("Dupont est fort ?")).toContain("302 W");
    expect(said("How strong is Marie Dupont?")).toContain("302 W");
    expect(said("How strong is Marie?")).toContain("301 W");
    expect(said("How strong is Neil?")).toContain("303 W");
    // "Strong" and "le" are words of the question here, not the riders 20 and 30 s behind.
    expect(said("is the rider ahead strong?")).toContain("301 W");
    expect(said("le coureur devant est fort ?")).toContain("301 W");
  });

  it("refuses when rival data is missing or stale", () => {
    const ctx = {
      model: { cp: 260, wPrime: 22000 },
      power: { status: "ok" as const, value: 245 },
      balanceJ: 19000,
      nowMs: 100_000,
      rivals: { updatedAtMs: 50_000, source: "sauce" as const, nearby },
    };
    expect(prepareAnswer("stay here or jump across?", ctx).kind).toBe("refuse");
  });

  it("simulates a consistent peloton in replay mode", () => {
    const snap = simulateReplayRivals({ t: 120, power: 240, speedKmh: 40 }, 1000);
    expect(snap.source).toBe("replay");
    expect(clusterRivals(snap.nearby).groupAhead?.size).toBe(2);
    expect(snap.nearby[0]?.flag).toBe("🇫🇷");
    expect(snap.nearby[0]?.firstName).toBe("Lucas");
  });

  it("converts Zwift country codes to ISO codes and flags", () => {
    expect(countryAlpha2(250)).toBe("FR");
    expect(countryFlag("FR")).toBe("🇫🇷");
    expect(countryAlpha2(826)).toBe("GB");
    expect(countryFlag(countryAlpha2(528))).toBe("🇳🇱");
  });

  it("analyzes the overall form of the surrounding riders without exposing names", () => {
    const snap = simulateReplayRivals({ t: 120, power: 240, speedKmh: 40 }, 1000);
    expect(parseQuestion("what shape are the others around me in?").intent).toBe("peloton");

    const facts = assessPelotonForm({ nearby: snap.nearby, myCpW: 250, myWeightKg: 70, balancePercent: 78 });
    expect(facts.nearbyCount).toBe(5);
    expect(facts.fatiguedCount).toBeGreaterThanOrEqual(2);

    const prepared = prepareAnswer("what shape are the others around me in?", {
      model: { cp: 250, wPrime: 20000 },
      power: { status: "ok", value: 240 },
      balanceJ: 15600,
      weightKg: 70,
      rivals: snap,
      nowMs: 1000,
    });
    expect(prepared.kind).toBe("ready");
    if (prepared.kind !== "ready") throw new Error();
    const clean = validateCoachRequest(JSON.parse(JSON.stringify(prepared.request)));
    const msg = buildMessage(clean);
    expect(msg).toContain("Nearby riders: 5");
    expect(msg).not.toContain("Lucas");
  });
});
