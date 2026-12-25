import { describe, expect, it } from "vitest";
import { t } from "../app/shared/i18n";
import { FR } from "../app/shared/i18n/fr";
import { prepareAnswer } from "../src/coach/answer";
import { buildMessage, systemPrompt } from "../src/coach/prompt";
import { parseQuestion } from "../src/coach/questions";
import { validateCoachRequest } from "../src/coach/request";
import type { NearbyRider } from "../src/rivals/types";

const model = { cp: 200, wPrime: 20000 };
const ok = { status: "ok" as const, value: 210 };
const ctx = { model, power: ok, balanceJ: 16000, avg30s: 200, progress: { remainingM: 8000, speedKmh: 36 } };

const nearby: NearbyRider[] = [
  { id: "1", name: "Alice", gapS: 4.0, powerW: 300, wkg: 4.5, speedKmh: 42, category: "A", ftpWkg: 4.4 },
  { id: "2", name: "Bob", gapS: 5.0, powerW: 290, wkg: 4.1, speedKmh: 42, category: "B", ftpWkg: 3.9 },
];

describe("coach in French", () => {
  it("understands every quick question of the race screen once translated", () => {
    expect(parseQuestion(t("can I attack?", undefined, "fr")).intent).toBe("attack");
    expect(parseQuestion(t("how am I doing?", undefined, "fr")).intent).toBe("status");
    expect(parseQuestion(t("stay here or bridge?", undefined, "fr")).intent).toBe("bridge");
    expect(parseQuestion(t("is the rider ahead strong?", undefined, "fr")).intent).toBe("rival");
    expect(parseQuestion(t("how strong are the riders around me?", undefined, "fr")).intent).toBe("peloton");
    expect(parseQuestion(t("how strong is {name}?", { name: "Alice" }, "fr")).intent).toBe("rival");
    expect(parseQuestion(t("how hard can I keep going?", undefined, "fr"))).toEqual({ intent: "hold", horizon: true });
    expect(parseQuestion(t("how long can I hold this?", undefined, "fr"))).toEqual({ intent: "hold" });
    expect(parseQuestion(t("am I in the right zone?", undefined, "fr"))).toEqual({ intent: "zone" });
    expect(parseQuestion(t("+80 W for 2 min?", undefined, "fr"))).toEqual({ intent: "attack", deltaPower: 80, durationS: 120 });
  });

  it("reads French numbers: decimal comma and spoken durations", () => {
    expect(parseQuestion("il reste 4,5 km, je peux attaquer ?")).toMatchObject({ intent: "attack", remainingKm: 4.5 });
    expect(parseQuestion("80 W de plus pendant 2 min ?")).toMatchObject({ intent: "attack", deltaPower: 80, durationS: 120 });
  });

  it("writes the immediate answer in French, verdict first", () => {
    const r = prepareAnswer("je peux attaquer ?", { ...ctx, language: "fr" });
    if (r.kind !== "ready") throw new Error();
    expect(r.quickText).toBe("Partiel : 300 W pendant 2 min 40 s maximum.");
    expect(r.request.language).toBe("fr");
  });

  it("passes a free question on in French, and refuses an empty one in French", () => {
    const free = prepareAnswer("je mange quelque chose ?", { ...ctx, language: "fr" });
    expect(free).toMatchObject({ kind: "ready", request: { kind: "free", language: "fr" } });
    if (free.kind !== "ready") throw new Error();
    expect(free.quickText).toMatch(/^Je ne peux pas répondre à ça sans modèle d'IA\. Réserve \d+ %\.$/);
    const r = prepareAnswer("@@@", { ...ctx, language: "fr" });
    expect(r).toMatchObject({ kind: "refuse" });
    if (r.kind !== "refuse") throw new Error();
    expect(r.text).toMatch(/^Je réponds à/);
  });

  it("uses a decimal comma and a French label for a rival", () => {
    const now = Date.now();
    const r = prepareAnswer("celui devant est-il fort ?", {
      ...ctx,
      model: { cp: 260, wPrime: 22000 },
      weightKg: 70,
      rivals: { updatedAtMs: now, source: "sauce" as const, nearby },
      nowMs: now,
      language: "fr",
    });
    if (r.kind !== "ready" || r.request.kind !== "rival") throw new Error();
    expect(r.quickText).toBe("Plus fort que ton seuil (+4 s · 300 W, 4,5 W/kg, cat. A).");
    expect(r.request.facts.riderLabel).toBe("Coureur devant");
  });
});

describe("answer language sent to the server", () => {
  it("keeps the language through validation and defaults to English", () => {
    const r = prepareAnswer("comment je suis ?", { ...ctx, language: "fr" });
    if (r.kind !== "ready") throw new Error();
    expect(validateCoachRequest(JSON.parse(JSON.stringify(r.request))).language).toBe("fr");

    const { language: _ignored, ...older } = r.request;
    expect(validateCoachRequest(JSON.parse(JSON.stringify(older))).language).toBe("en");
  });

  it("rejects an unknown language", () => {
    const r = prepareAnswer("how am I doing?", ctx);
    if (r.kind !== "ready") throw new Error();
    expect(() => validateCoachRequest({ ...r.request, language: "de" })).toThrow(/language/);
  });

  it("asks the model to answer in the rider's language, from facts written in English", () => {
    expect(systemPrompt("en")).toContain("You answer in English");
    expect(systemPrompt("fr")).toContain("You answer in French");
    // No racing word given as an example: a small model put them in most answers, to a rider alone on the road too.
    expect(systemPrompt("fr")).not.toMatch(/roues|relance|cram|pédale|boucher/i);
    // Written for the ear: units in full and no invented numbers.
    expect(systemPrompt("en")).toContain("write units in full");
    expect(systemPrompt("fr")).toContain("never invent a number");
    const r = prepareAnswer("comment je suis ?", { ...ctx, language: "fr" });
    if (r.kind !== "ready") throw new Error();
    expect(buildMessage(r.request)).toContain("Energy reserve: 80%");
  });
});

describe("the race window's questions in both languages", () => {
  it("are understood as the button means them", () => {
    const buttons: [string, string, boolean?][] = [
      ["can I attack?", "attack"],
      ["how am I doing?", "status"],
      ["how hard can I keep going?", "hold", true],
      ["how long can I hold this?", "hold"],
      ["am I in the right zone?", "zone"],
    ];
    for (const [en, intent, horizon] of buttons) {
      for (const text of [en, FR[en] as string]) {
        const q = parseQuestion(text);
        expect(q.intent, text).toBe(intent);
        expect(q.horizon, text).toBe(horizon);
      }
    }
  });
});
