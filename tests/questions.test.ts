import { describe, expect, it } from "vitest";
import { parseQuestion } from "../src/coach/questions";
import { prepareAnswer } from "../src/coach/answer";
import { validateCoachRequest } from "../src/coach/request";
import { buildMessage } from "../src/coach/prompt";

describe("parseQuestion", () => {
  it("comprend les questions d'attaque", () => {
    expect(parseQuestion("je peux attaquer ?")).toEqual({ intent: "attack" });
    expect(parseQuestion("Je peux partir à 350 W ?")).toEqual({ intent: "attack", targetPower: 350 });
    expect(parseQuestion("+80 W pendant 2 min ?")).toEqual({ intent: "attack", deltaPower: 80 });
    expect(parseQuestion("100 watts de plus, il reste 4,5 km")).toEqual({
      intent: "attack",
      deltaPower: 100,
      remainingKm: 4.5,
    });
  });
  it("comprend les questions d'etat", () => {
    expect(parseQuestion("comment je suis ?").intent).toBe("status");
    expect(parseQuestion("il me reste quelle réserve").intent).toBe("status");
  });
  it("ne devine pas une question inconnue", () => {
    expect(parseQuestion("quelle heure est-il").intent).toBe("unknown");
  });
});

const model = { cp: 200, wPrime: 20000 };
const ok = { status: "ok" as const, value: 210 };
// 36 km/h = 10 m/s ; 8000 m = 800 s
const ctx = { model, power: ok, balanceJ: 16000, avg30s: 200, progress: { remainingM: 8000, speedKmh: 36 } };

describe("prepareAnswer", () => {
  it("attaque par defaut a +100 W sur la moyenne 30 s : 300 W pendant 160 s", () => {
    const r = prepareAnswer("je peux attaquer ?", ctx);
    expect(r.kind).toBe("ready");
    if (r.kind !== "ready" || r.request.kind !== "attack") throw new Error();
    expect(r.request.facts.targetPower).toBe(300);
    expect(r.request.facts.verdict).toBe("partial");
    expect(r.request.facts.attackSeconds).toBe(160);
    expect(r.quickText).toBe("Partiel : 300 W pendant 2 min 40 s maximum.");
  });

  it("respecte l'ecart regle par l'utilisateur", () => {
    const r = prepareAnswer("je peux attaquer ?", { ...ctx, defaultDeltaW: 50 });
    if (r.kind !== "ready" || r.request.kind !== "attack") throw new Error();
    expect(r.request.facts.targetPower).toBe(250);
  });

  it("utilise la distance donnee dans la question", () => {
    const r = prepareAnswer("je peux attaquer à 300 W, il reste 1 km", ctx);
    if (r.kind !== "ready" || r.request.kind !== "attack") throw new Error();
    // 1000 m a 10 m/s = 100 s ; 16000 J / 100 W = 160 s >= 100 s : tenable
    expect(r.request.facts.verdict).toBe("go");
    expect(r.quickText).toBe("Oui : 300 W tenables jusqu'à l'arrivée.");
  });

  it("refuse si la puissance est perdue", () => {
    const r = prepareAnswer("je peux attaquer ?", { ...ctx, power: { status: "stale", ageMs: 6000, lastRaw: 250 } });
    expect(r).toEqual({ kind: "refuse", text: "Pas de réponse : puissance perdue depuis 6 s." });
  });

  it("refuse une attaque sans distance restante", () => {
    const r = prepareAnswer("je peux attaquer ?", { ...ctx, progress: undefined });
    expect(r.kind).toBe("refuse");
  });

  it("repond a l'etat meme sans distance", () => {
    const r = prepareAnswer("comment je suis ?", { ...ctx, progress: undefined });
    if (r.kind !== "ready" || r.request.kind !== "status") throw new Error();
    expect(r.request.facts).toEqual({ balancePercent: 80, cp: 200, avg30s: 200, profileLikelyLow: false });
    expect(r.quickText).toBe("Réserve 80 %.");
  });
});

describe("validateCoachRequest", () => {
  it("ne garde que les faits connus (aucune donnee brute ne passe)", () => {
    const r = prepareAnswer("comment je suis ?", ctx);
    if (r.kind !== "ready") throw new Error();
    const sneaky = { ...r.request, facts: { ...r.request.facts, watts: [200, 300] }, fit: "..." };
    const clean = validateCoachRequest(JSON.parse(JSON.stringify(sneaky)));
    expect(clean).toEqual(r.request);
    expect(buildMessage(clean)).toContain("Reserve d'energie : 80 %");
  });

  it("refuse une valeur hors bornes ou un type inconnu", () => {
    expect(() => validateCoachRequest({ kind: "status", facts: { balancePercent: 50, cp: 99999, profileLikelyLow: false } })).toThrow();
    expect(() => validateCoachRequest({ kind: "autre", facts: {} })).toThrow();
    expect(() => validateCoachRequest("texte")).toThrow();
  });
});
