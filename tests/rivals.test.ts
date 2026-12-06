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

describe("rivaux et groupes (phase 4)", () => {
  it("regroupe correctement mon peloton, le groupe devant et le groupe derriere", () => {
    const c = clusterRivals(nearby);
    expect(c.currentGroup?.size).toBe(1);
    expect(c.groupAhead?.size).toBe(2);
    expect(c.groupAhead?.gapS).toBe(4.5);
    expect(c.groupAhead?.avgPowerW).toBe(295);
    expect(c.groupBehind?.size).toBe(1);
    expect(c.closestAhead?.id).toBe("1");
  });

  it("decide de sauter ou rester selon la reserve W'", () => {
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

  it("evalue le niveau d'un rival devant sans exposer son nom personnel", () => {
    const facts = assessRival({ rider: nearby[0]!, myCpW: 250, myWeightKg: 70 });
    expect(facts.level).toBe("stronger");
    expect(facts.riderLabel).toBe("Coureur devant");
    expect(facts.category).toBe("A");
  });

  it("comprend les questions bridge et rival et valide les faits", () => {
    expect(parseQuestion("je reste ici ou je saute ?").intent).toBe("bridge");
    expect(parseQuestion("celui devant est-il fort ?").intent).toBe("rival");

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

    const bridge = prepareAnswer("je reste ici ou je saute ?", ctx);
    expect(bridge.kind).toBe("ready");
    if (bridge.kind !== "ready") throw new Error();
    const cleanBridge = validateCoachRequest(JSON.parse(JSON.stringify(bridge.request)));
    expect(buildMessage(cleanBridge)).toContain("Ecart avec le groupe devant");

    const rival = prepareAnswer("celui devant est-il fort ?", ctx);
    expect(rival.kind).toBe("ready");
    if (rival.kind !== "ready") throw new Error();
    const cleanRival = validateCoachRequest(JSON.parse(JSON.stringify(rival.request)));
    expect(buildMessage(cleanRival)).toContain("Categorie publique : A");
    expect(buildMessage(cleanRival)).not.toContain("Alice");
  });

  it("refuse si les donnees rivaux sont absentes ou perimees", () => {
    const ctx = {
      model: { cp: 260, wPrime: 22000 },
      power: { status: "ok" as const, value: 245 },
      balanceJ: 19000,
      nowMs: 100_000,
      rivals: { updatedAtMs: 50_000, source: "sauce" as const, nearby },
    };
    expect(prepareAnswer("je reste ici ou je saute ?", ctx).kind).toBe("refuse");
  });

  it("simule un peloton coherent en mode rejeu", () => {
    const snap = simulateReplayRivals({ t: 120, power: 240, speedKmh: 40 }, 1000);
    expect(snap.source).toBe("replay");
    expect(clusterRivals(snap.nearby).groupAhead?.size).toBe(2);
    expect(snap.nearby[0]?.flag).toBe("🇫🇷");
    expect(snap.nearby[0]?.firstName).toBe("Lucas");
  });

  it("convertit les codes pays Zwift en code ISO et drapeau", () => {
    expect(countryAlpha2(250)).toBe("FR");
    expect(countryFlag("FR")).toBe("🇫🇷");
    expect(countryAlpha2(826)).toBe("GB");
    expect(countryFlag(countryAlpha2(528))).toBe("🇳🇱");
  });

  it("analyse l'etat de forme global du peloton autour sans exposer de noms", () => {
    const snap = simulateReplayRivals({ t: 120, power: 240, speedKmh: 40 }, 1000);
    expect(parseQuestion("quel est l'état de forme des autres autour de moi ?").intent).toBe("peloton");

    const facts = assessPelotonForm({ nearby: snap.nearby, myCpW: 250, myWeightKg: 70, balancePercent: 78 });
    expect(facts.nearbyCount).toBe(5);
    expect(facts.fatiguedCount).toBeGreaterThanOrEqual(2);

    const prepared = prepareAnswer("quel est l'état de forme des autres autour de moi ?", {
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
    expect(msg).toContain("Coureurs proches : 5");
    expect(msg).not.toContain("Lucas");
  });
});
