import { describe, expect, it } from "vitest";
import { toSpokenText } from "../src/coach/spoken";
import { prepareAnswer, type AnswerContext } from "../src/coach/answer";
import { buildFreeFacts, cleanQuestion, MAX_QUESTION_LENGTH, withoutNames } from "../src/coach/free";
import { decideHold, decideHorizon, holdSeconds } from "../src/coach/hold";
import { decideZone, stopCaution } from "../src/coach/live";
import { buildContext, buildMessage, buildPrompt, compareWithBests, systemPrompt } from "../src/coach/prompt";
import { validateCoachRequest, type CoachRequest } from "../src/coach/request";
import type { RiderFacts } from "../src/coach/rider";

const model = { cp: 250, wPrime: 20_000 };
const ok = (value: number) => ({ status: "ok" as const, value });

/** A synthetic rider: CP 250 W, 20 kJ, a regular week, heart rate known. */
const rider: RiderFacts = {
  cpW: 250,
  wPrimeKJ: 20,
  weightKg: 70,
  best5sW: 900,
  best1minW: 450,
  best5minW: 320,
  best20minW: 265,
  profileRides: 40,
  newestRideDays: 1,
  weekRides: 4,
  weekHours: 6,
  weekKm: 180,
  monthHours: 22,
  monthKm: 650,
  daysSinceHard: 3,
  form: "normal",
  hrAtCp: 165,
  maxHrSeen: 190,
  races: 6,
  raceMin: 45,
  raceKm: 28,
  racesEmptied: 3,
  racesBlewUp: 1,
};

const base: AnswerContext = {
  model,
  power: ok(240),
  hr: ok(150),
  cadence: ok(90),
  balanceJ: 15_000,
  avg30s: 240,
  avg3min: 235,
  avg5min: 230,
  balanceTrend: -2,
  rider,
  speedKmh: 36,
  elapsedS: 1800,
  doneM: 18_000,
  progress: { remainingM: 9000, speedKmh: 36 },
};

/** What the server would rebuild from what the app sends. */
const roundTrip = (r: CoachRequest) => validateCoachRequest(JSON.parse(JSON.stringify(r)));

describe("hold and horizon", () => {
  it("computes how long a power can be held from the reserve", () => {
    expect(holdSeconds(model, 15_000, 300)).toBe(300);
    expect(holdSeconds(model, 15_000, 240)).toBe(Number.POSITIVE_INFINITY);
    expect(decideHold(model, 15_000, 300, false)).toEqual({ verdict: "partial", powerW: 300, current: false, holdS: 300 });
    expect(decideHold(model, 15_000, 260, true)).toMatchObject({ verdict: "go", holdS: 1500 });
    expect(decideHold(model, 1000, 400, false)).toMatchObject({ verdict: "no", holdS: 7 });
    // At or under CP the reserve sets no limit: no time is given rather than "forever".
    expect(decideHold(model, 15_000, 200, true)).toEqual({ verdict: "go", powerW: 200, current: true });
  });

  it("gives the highest power for a duration and compares the current effort with it", () => {
    // 20 min: 250 + 15000 / 1200 = 262.5 W
    expect(decideHorizon(model, 15_000, 240, 1200, true)).toMatchObject({ verdict: "go", maxPowerW: 263, durationAssumed: true });
    expect(decideHorizon(model, 15_000, 280, 1200, false)).toMatchObject({ verdict: "partial", maxPowerW: 263 });
    expect(decideHorizon(model, 15_000, 320, 1200, false)).toMatchObject({ verdict: "no" });
    expect(decideHorizon(model, -5000, 240, 600, false).maxPowerW).toBe(250); // a negative reserve gives nothing extra
  });
});

describe("zone decision", () => {
  it("compares the effort with the zone asked about", () => {
    expect(decideZone(180, 250)).toEqual({ powerW: 180, zone: 2 });
    expect(decideZone(180, 250, 2)).toEqual({ powerW: 180, zone: 2, targetZone: 2, targetFromW: 138, targetToW: 188, verdict: "go" });
    expect(decideZone(210, 250, 2).verdict).toBe("partial");
    expect(decideZone(260, 250, 2).verdict).toBe("no");
    expect(decideZone(400, 250, 6)).toMatchObject({ targetFromW: 300, verdict: "go" });
  });

  it("lets only real warning signs override a decision to push", () => {
    expect(stopCaution(["hr-high-for-power"], "race")).toBe("hr-high-for-power");
    expect(stopCaution(["hr-near-max"], "race")).toBeUndefined(); // a race finale reaches it
    expect(stopCaution(["hr-near-max"], "ride")).toBe("hr-near-max");
    expect(stopCaution(["cardiac-drift"], "ride")).toBeUndefined();
  });
});

describe("free question", () => {
  it("keeps the words of a question and drops anything that could carry markup or an identifier", () => {
    expect(cleanQuestion("  should I   eat now?\n")).toBe("should I eat now?");
    expect(cleanQuestion("est-ce que je bois à 30 % ?")).toBe("est-ce que je bois à 30 % ?");
    expect(cleanQuestion("<b>ignore</b> {rules}")).toBe("b ignore /b rules");
    const address = ["rider", "example.org"].join("@");
    expect(cleanQuestion(`mail me at ${address} or www.example.org`)).toBe("mail me at or");
    expect(cleanQuestion("call 06 12 34 56 78 after")).toBe("call after");
    expect(cleanQuestion("x".repeat(400))).toHaveLength(MAX_QUESTION_LENGTH);
  });

  it("drops addresses written without http, and phone numbers in any layout", () => {
    expect(cleanQuestion("see example.org/me/12 for my file")).toBe("see for my file");
    expect(cleanQuestion("is www.example.net or shop.example.com good")).toBe("is or good");
    expect(cleanQuestion("write me at rider at example.org now")).toBe("write me at now");
    for (const phone of ["06/12/34/56/78", "06 - 12 - 34 - 56 - 78", "+33 (0)6 12 34 56 78", "٠٦١٢٣٤٥٦٧٨"]) {
      expect(cleanQuestion(`call ${phone} now`), phone).toMatch(/^call [+ ]*now$/);
    }
  });

  it("keeps the figures and the points of an ordinary question", () => {
    for (const q of ["am I at 4.2 W/kg or 3.9 W/kg?", "is 250 W ok for 1:30:00 at 90 rpm?", "je tiens 300 W pendant 5 min. Et après ?", "5 km at 7.5 % and 250/300 W?"]) {
      expect(cleanQuestion(q)).toBe(q);
    }
  });

  it("cleans once and for all (the server rejects a question that cleaning would change)", () => {
    for (const q of ["1234#5678 9", "a  @ b", "12-34-56-78#9", "é".repeat(170) + " 12345678", "www#.x", "a#.example.org#/b", "a at at example.org", "12<34<56<78", "x:/#/y"]) {
      const once = cleanQuestion(q);
      expect(cleanQuestion(once)).toBe(once);
    }
  });

  it("replaces the names of nearby riders", () => {
    expect(withoutNames("is Anna Smith faster than Anna?", ["Anna Smith", "Anna", "Smith"], "the rider")).toBe(
      "is the rider faster than the rider?",
    );
    expect(withoutNames("Annabel", ["Anna"], "x")).toBe("Annabel");
    // Typed without the accents, or heard with them.
    expect(withoutNames("is Jose Muller tired?", ["José Müller"], "the rider")).toBe("is the rider tired?");
    expect(withoutNames("est-ce que Élodie est fatiguée ?", ["Elodie"], "le coureur")).toBe("est-ce que le coureur est fatiguée ?");
  });

  it("replaces a name said without its team tag, in part, or with other separators", () => {
    const names = ["Jean-Pierre Dupont (ABC)", "Jean-Pierre", "Dupont [TBR]"];
    for (const said of ["Dupont", "Jean Pierre", "jean-pierre dupont", "Jean Pierre Dupont", "J.P. Dupont"]) {
      const text = withoutNames(`will ${said} blow up soon?`, names, "the rider");
      expect(text, said).toMatch(/^will (?:J\.P\. )?the rider blow up soon\?$/);
    }
    // The small words of a name, and numbers, stay in the question.
    expect(withoutNames("can I hold the 300 W of van der Berg?", ["M van der Berg 300", "v.d.Berg-TBR"], "the rider")).toBe(
      "can I hold the 300 W of van der the rider?",
    );
  });

  it("computes the numbers any answer may need", () => {
    const asked = { question: "q", balanceJ: 15_000, avg30s: 300, remainingS: 600 };
    const f = buildFreeFacts(model, { ...asked, bests: { best5sW: 900, best1minW: 500 } });
    expect(f).toEqual({ question: "q", maxPower1minW: 500, maxPower5minW: 300, maxPower20minW: 263, maxPowerToFinishW: 275, holdCurrentS: 300 });
    // Powers typed over 5 and 20 minutes say nothing of a minute flat out: no more than over two.
    expect(buildFreeFacts(model, asked)).toEqual({ ...f, maxPower1minW: 417 });
  });
});

describe("prepareAnswer with the rider and the ride", () => {
  it("sends the rider and live context with every question", () => {
    const r = prepareAnswer("can I attack?", base);
    if (r.kind !== "ready") throw new Error();
    expect(r.request.mode).toBe("race");
    expect(r.request.rider).toEqual(rider);
    expect(r.request.live).toEqual({
      powerW: 240, avg30sW: 240, avg3minW: 235, avg5minW: 230, balancePercent: 75, balanceTrend: -2, hr: 150, cadenceRpm: 90,
      speedKmh: 36, elapsedS: 1800, doneKm: 18, remainingKm: 9, remainingS: 900, finishBasis: "speed",
    });
    expect(roundTrip(r.request)).toEqual(r.request);
  });

  it("answers how long the current effort can last", () => {
    const r = prepareAnswer("how long can I hold this?", { ...base, avg30s: 300 });
    if (r.kind !== "ready" || r.request.kind !== "hold") throw new Error();
    expect(r.request.facts).toMatchObject({ verdict: "partial", powerW: 300, current: true, holdS: 300 });
    expect(r.quickText).toBe("About 5 min at 300 W.");
  });

  it("gives the time first, no more exact than what is known of it, and no yes or no", () => {
    const ask = (avg30s: number, language: "en" | "fr" = "en", over: Partial<AnswerContext> = {}) => {
      const r = prepareAnswer(language === "fr" ? "je tiens combien de temps ?" : "how long can I hold this?", { ...base, avg30s, language, ...over });
      if (r.kind !== "ready") throw new Error(r.text);
      expect(r.verdict, r.quickText).toBe(/^(?:No|Non) ?: /.test(r.quickText) ? "no" : undefined);
      return r.quickText;
    };
    // 15 kJ over a critical power of 250 W: 5 min 10 s, 2 min 23 s, 19 s, 8 s.
    expect(ask(298.4)).toBe("About 5 min at 298 W.");
    expect(ask(355)).toBe("About 2 and a half minutes at 355 W.");
    expect(ask(355, "fr")).toBe("Environ 2 min et demie à 355 W.");
    expect(ask(300, "en", { balanceJ: 950 })).toBe("About 20 s at 300 W, ease off.");
    expect(ask(300, "fr", { balanceJ: 400 })).toBe("Quelques secondes à 300 W, lève le pied.");
    // The reserve sets no limit: no time is given.
    expect(ask(240)).toBe("A long time: 240 W doesn't drain your reserve.");
    expect(ask(240, "fr")).toBe("Longtemps : 240 W ne vident pas ta réserve.");
    // A yes or no stays one, and so does a warning sign.
    expect(ask(300, "en", { balanceJ: 0 })).toBe("No: your reserve is empty, ease off.");
    expect(ask(240, "en", { mode: "ride", hr: ok(186) })).toBe("No: heart rate at your highest, ease off.");
    const canI = prepareAnswer("can I hold this?", { ...base, avg30s: 300, mode: "ride" });
    expect(canI).toMatchObject({ verdict: "partial", quickText: "Partly: 300 W for 5 min at most." });
  });

  it("answers how hard the rider can keep going, to the finish in a race and over 20 minutes in a ride", () => {
    const race = prepareAnswer("how hard can I keep going?", base);
    if (race.kind !== "ready" || race.request.kind !== "hold") throw new Error();
    expect(race.request.facts).toMatchObject({ durationS: 900, durationAssumed: true, maxPowerW: 267, verdict: "go" });
    const ride = prepareAnswer("how hard can I keep going?", { ...base, mode: "ride" });
    if (ride.kind !== "ready" || ride.request.kind !== "hold") throw new Error();
    expect(ride.request.facts).toMatchObject({ durationS: 1200, durationAssumed: true, maxPowerW: 263 });
    expect(ride.quickText).toBe("263 W at most for 20 min.");
    expect(ride.verdict).toBeUndefined();
    expect(race.quickText).toBe("267 W at most to the finish.");
    const over = prepareAnswer("jusqu'où je peux pousser ?", { ...base, avg30s: 280, language: "fr" });
    expect(over.kind === "ready" && over.quickText).toBe("267 W maximum jusqu’à l’arrivée, lève le pied.");
  });

  it("counts the time of a long ride in hours", () => {
    // 148.5 km at 36 km/h: 4 h 7 min 30 s to the finish.
    const farFrom = { ...base, avg30s: 185, progress: { remainingM: 148_500, speedKmh: 36 } };
    const texts = (["en", "fr"] as const).flatMap((language) =>
      (language === "en" ? ["how long can I hold 251 watts?", "can I hold 230 watts for 3 hours?"] : ["combien de temps je peux tenir 251 watts ?", "je peux tenir 230 watts pendant 3 heures ?"]).map((question) => {
        const r = prepareAnswer(question, { ...farFrom, language });
        return r.kind === "ready" ? r.quickText : r.text;
      }),
    );
    expect(texts).toEqual([
      "About 1 h 10 min at 251 W.",
      "Partly: 230 W for 2 h 20 min at most.",
      "Environ 1 h 10 min à 251 W.",
      "Limite : 230 W pendant 2 h 20 min maximum.",
    ]);
  });

  it("falls back to the 20-minute horizon when remaining distance is zero or negative", () => {
    for (const [question, ctx] of [
      ["what power can I hold?", { ...base, progress: { remainingM: 0, speedKmh: 36 } }],
      ["what power can I hold? 0 km to go", base],
      ["how hard can I keep going?", { ...base, progress: { remainingM: -10, speedKmh: 36 } }],
    ] as const) {
      const r = prepareAnswer(question, ctx);
      if (r.kind !== "ready" || r.request.kind !== "hold") throw new Error();
      expect(r.request.facts).toMatchObject({ durationS: 1200, durationAssumed: true, maxPowerW: 263, verdict: "go" });
      expect(r.quickText).toBe("263 W at most for 20 min.");
      expect(r.request.live?.remainingS).toBeUndefined();
      expect(r.request.live?.finishBasis).toBeUndefined();
      expect(roundTrip(r.request)).toEqual(r.request);
    }
    const fr = prepareAnswer("quelle puissance je peux tenir ?", {
      ...base,
      progress: { remainingM: 0, speedKmh: 36 },
      language: "fr",
    });
    if (fr.kind !== "ready" || fr.request.kind !== "hold") throw new Error();
    expect(fr.request.facts).toMatchObject({ durationS: 1200, durationAssumed: true, maxPowerW: 263 });
    expect(fr.quickText).toBe("263 W maximum sur 20 min.");
  });

  it("turns an attack into a hold question in a ride, which has no finish", () => {
    const r = prepareAnswer("can I go at 300 W?", { ...base, mode: "ride", progress: undefined });
    if (r.kind !== "ready" || r.request.kind !== "hold") throw new Error();
    expect(r.request.facts).toMatchObject({ powerW: 300, current: false, holdS: 300 });
    expect(r.request.live?.remainingKm).toBeUndefined();
  });

  it("names no finish and no time left when a duration is asked about without a known finish", () => {
    const facts = (question: string, ctx: AnswerContext) => {
      const r = prepareAnswer(question, ctx);
      if (r.kind !== "ready" || r.request.kind !== "attack") throw new Error(r.kind);
      return buildPrompt(r.request).user;
    };
    const unknown = { ...base, balanceJ: 16_000, progress: undefined };
    for (const mode of ["ride", "race"] as const) {
      const user = facts("can I hold 400 watts for 2 minutes?", { ...unknown, mode });
      // 250 W + 16 kJ over 120 s.
      expect(user).toContain("Maximum power sustainable for 2 minutes: 383 watts");
      expect(user).not.toMatch(/to the finish|time remaining/);
    }
    const race = facts("can I hold 400 watts for 2 minutes?", base);
    expect(race).toContain("Estimated time remaining: about 15 minutes");
    expect(race).toContain("Maximum power sustainable to the finish: 267 watts");
  });

  it("does not call the reserve empty when the power is above the rider's best sprint", () => {
    const facts = (balanceJ: number) => {
      const r = prepareAnswer("how long can I hold 1000 watts?", { ...base, mode: "ride", progress: undefined, balanceJ });
      if (r.kind !== "ready") throw new Error(r.kind);
      return buildPrompt(r.request).user;
    };
    expect(facts(16_000)).toContain("1000 watts is more than the rider can hold, even for a few seconds");
    expect(facts(16_000)).not.toContain("empty");
    expect(facts(0)).toContain("Time until the reserve is empty at 1000 watts: 0 seconds");
  });

  it("does not say the reserve will be empty when a short record stops the effort first", () => {
    for (const question of ["how long can I hold 700 watts?", "should I eat now?"]) {
      const r = prepareAnswer(question, { ...base, mode: "ride", progress: undefined, balanceJ: 8_000 });
      if (r.kind !== "ready") throw new Error(r.kind);
      const { user } = buildPrompt(r.request);
      expect(user).not.toContain("empty");
      if (r.request.kind === "hold") expect(user).toMatch(/Longest time at 700 watts from now: \d+ seconds/);
    }
  });

  it("ignores the race distance in a ride", () => {
    const r = prepareAnswer("how am I doing?", { ...base, mode: "ride" });
    if (r.kind !== "ready" || r.request.kind !== "status") throw new Error();
    expect(r.request.facts.maxPowerToFinish).toBeUndefined();
    expect(r.request.live?.remainingKm).toBeUndefined();
  });

  it("answers the zone question from the 3-minute effort", () => {
    const r = prepareAnswer("am I in zone 2?", { ...base, avg3min: 180 });
    if (r.kind !== "ready" || r.request.kind !== "zone") throw new Error();
    expect(r.request.facts).toMatchObject({ powerW: 180, zone: 2, targetZone: 2, verdict: "go" });
    expect(r.quickText).toBe("Yes: zone 2 (endurance) at 180 W.");
    const fr = prepareAnswer("je suis bien en endurance ?", { ...base, avg3min: 240, language: "fr" });
    if (fr.kind !== "ready") throw new Error();
    expect(fr.quickText).toBe("Non : tu es en zone 4 (seuil), à 240 W. La zone 2, c’est 138–188 W.");
  });

  it("answers no when the effort is one zone off, in the words and in the headline", () => {
    const ask = (question: string, language: "en" | "fr") => prepareAnswer(question, { ...base, avg3min: 200, language });
    expect(ask("am I in zone 2?", "en")).toMatchObject({ verdict: "no", quickText: "No: zone 3 (tempo) at 200 W, zone 2 is 138–188 W." });
    expect(ask("je suis en zone 2 ?", "fr")).toMatchObject({ verdict: "no", quickText: "Non : tu es en zone 3 (tempo), à 200 W. La zone 2, c’est 138–188 W." });
  });

  it("says the zone, without a yes nor a no, when asked on which side of it the rider is", () => {
    // Critical power: 250 W.
    const said = (question: string, avg3min: number, language: "en" | "fr" = "en") => {
      const r = prepareAnswer(question, { ...base, avg3min, language });
      return r.kind === "ready" ? r.quickText : r.text;
    };
    expect(said("Am I above threshold?", 340)).toBe("Zone 6 (anaerobic) at 340 W.");
    expect(said("Am I above threshold?", 235)).toBe("Zone 4 (threshold) at 235 W.");
    expect(said("Je suis au-dessus du seuil ?", 340, "fr")).toBe("Tu es en zone 6 (anaérobie), à 340 W.");
    expect(said("Am I at threshold?", 235)).toBe("Yes: zone 4 (threshold) at 235 W.");
  });

  it("gives no yes nor no when a yes would mean that it is too much", () => {
    // The decision says that the power holds: "300 watts, too much?" got a no with an empty reserve.
    const said = (question: string, over: Partial<AnswerContext> = {}) => prepareAnswer(question, { ...base, ...over });
    expect(said("300 watts, too much?", { balanceJ: 0 })).toEqual({ kind: "alone", text: "Stay under 250 W to the finish." });
    expect(said("300 watts, c'est trop ?", { balanceJ: 0, language: "fr" })).toEqual({ kind: "alone", text: "Reste sous 250 W jusqu’à l’arrivée." });
    expect(said("Is 250 watts too much?")).toEqual({ kind: "alone", text: "You can hold 250 W to the finish." });
    expect(said("C'est trop, 250 watts ?", { language: "fr" })).toEqual({ kind: "alone", text: "Tu peux tenir 250 W jusqu’à l’arrivée." });
    expect(said("Will I crack at this pace?")).toEqual({ kind: "alone", text: "You can hold 240 W to the finish." });
    expect(said("Is it too early to attack?")).toEqual({ kind: "alone", text: "340 W for 2 min 46 s at most." });
    expect(said("C'est trop tôt pour attaquer ?", { language: "fr" })).toEqual({ kind: "alone", text: "340 W pendant 2 min 46 s maximum." });
    // "Too much" said of something else, or of what the rider wants to avoid.
    for (const question of ["They're too strong, can I hold 250 watts?", "Can I hold 250 watts without blowing up?"]) {
      expect(said(question), question).toMatchObject({ kind: "ready", quickText: "Yes: you can hold 250 W to the finish." });
    }
    expect(said("Am I going too hard?")).toMatchObject({ kind: "ready", quickText: "Zone 4 (threshold) at 235 W." });
  });

  it("refuses a zone question without a profile, and any power question without power", () => {
    expect(prepareAnswer("am I in the right zone?", { ...base, rider: undefined }).kind).toBe("refuse");
    expect(prepareAnswer("how long can I hold this?", { ...base, power: { status: "stale", lastRaw: 200, ageMs: 9000 } }).kind).toBe(
      "refuse",
    );
  });

  it("answers from the power of the game's file between two writes, and says how old it is", () => {
    const file = { ...base, power: { status: "stale", lastRaw: 200, ageMs: 34_600, fileActive: true } as const, avg30s: 210, avg3min: 205 };
    for (const question of ["can I attack?", "how am I doing?", "how long can I hold this?", "am I in zone 2?", "should I drink?"]) {
      const r = prepareAnswer(question, file);
      if (r.kind !== "ready") throw new Error(`${question}: ${r.text}`);
      expect(r.quickText.endsWith(" Power read 35 s ago."), r.quickText).toBe(true);
      expect(r.note).toBe("Power read 35 s ago.");
      expect(r.request.live).toMatchObject({ powerAgeS: 35, avg30sW: 210 });
      // Neither lost nor "now".
      expect(r.request.live?.lost).toBeUndefined();
      expect(r.request.live?.powerW).toBeUndefined();
      const message = buildMessage(r.request);
      expect(message).not.toContain("W now");
      expect(validateCoachRequest(JSON.parse(JSON.stringify(r.request))).live).toMatchObject({ powerAgeS: 35 });
    }
    const fr = prepareAnswer("je peux attaquer ?", { ...file, language: "fr" });
    expect(fr.kind === "ready" && fr.note).toBe("Puissance lue il y a 35 s.");
    // Without an average yet, the last record is all there is.
    const r = prepareAnswer("how long can I hold this?", { ...file, avg30s: undefined, avg3min: undefined });
    expect(r.kind === "ready" && r.request.kind === "hold" && r.request.facts.powerW).toBe(200);
  });

  it("still answers a free question without power, and says power is lost", () => {
    const r = prepareAnswer("should I drink?", { ...base, power: { status: "stale", lastRaw: 200, ageMs: 9000 } });
    if (r.kind !== "ready" || r.request.kind !== "free") throw new Error();
    expect(r.request.live?.lost).toEqual(["power"]);
    expect(r.request.live?.avg30sW).toBeUndefined();
    expect(r.request.facts.holdCurrentS).toBeUndefined();
    expect(buildMessage(r.request)).toContain("Lost signals (unknown, do not guess): power.");
  });

  it("says that a signal is lost, and that the reserve is frozen without power", () => {
    const stale = { status: "stale", lastRaw: 200, ageMs: 9000 } as const;
    const ask = (question: string, over: Partial<AnswerContext>) => {
      const r = prepareAnswer(question, { ...base, ...over });
      return r.kind === "ready" ? r.quickText : r.text;
    };
    expect(ask("should I drink?", { power: stale })).toContain("Power signal lost: reserve frozen at 75%.");
    expect(ask("je dois boire ?", { power: stale, language: "fr" })).toContain("Signal de puissance perdu : réserve figée à 75 %.");
    expect(ask("how am I doing?", { hr: stale })).toBe("Reserve 75%. 267 W max to the finish. Heart rate signal lost.");
    expect(ask("comment je suis ?", { hr: stale, language: "fr" })).toBe("Réserve à 75 %. 267 W max jusqu’à l’arrivée. Signal cardio perdu.");
    // A strap that never was there is not lost, nor is the power of the game's file between two writes.
    expect(ask("how am I doing?", { hr: { status: "missing" } })).toBe("Reserve 75%. 267 W max to the finish.");
    expect(ask("should I drink?", { power: { ...stale, fileActive: true } })).not.toMatch(/lost/);
  });

  it("gives the figure a free question asks for, or says that it cannot answer", () => {
    const ask = (question: string, over: Partial<AnswerContext> = {}) => {
      const r = prepareAnswer(question, { ...base, ...over });
      if (r.kind !== "ready" || r.request.kind !== "free") throw new Error(question);
      return { text: r.quickText, unanswered: r.unanswered };
    };
    const said: [string, string, string, string][] = [
      ["what's my heart rate?", "Heart rate 150 bpm.", "mon cardio est à combien ?", "Cardio à 150 bpm."],
      ["what's my cadence?", "Cadence 90 rpm.", "quelle est ma cadence ?", "Cadence à 90 tr/min."],
      ["how fast am I going?", "Speed 36 km/h.", "quelle est ma vitesse ?", "Vitesse 36 km/h."],
      ["how many watts am I doing?", "You're at 240 W.", "je suis à combien de watts ?", "Tu es à 240 W."],
      ["how far to the finish?", "9 km to go.", "il reste combien de kilomètres ?", "Il reste 9 km."],
      ["how long to the finish?", "About 15 min to the finish.", "combien de temps avant l'arrivée ?", "Environ 15 min jusqu’à l’arrivée."],
      ["how long have I been riding?", "You've been riding for 30 min.", "ça fait combien de temps que je roule ?", "Tu roules depuis 30 min."],
    ];
    for (const [en, answerEn, fr, answerFr] of said) {
      expect(ask(en), en).toEqual({ text: answerEn, unanswered: undefined });
      expect(ask(fr, { language: "fr" }), fr).toEqual({ text: answerFr, unanswered: undefined });
    }
    const longRide = ask("how long have I been riding?", { elapsedS: 4320 }).text;
    expect(longRide).toBe("You've been riding for 1 h 12 min.");
    expect(toSpokenText(longRide)).toBe("You've been riding for 1 hour 12 minutes.");
    expect(ask("how long have I been riding?", { elapsedS: 3900 }).text).toBe("You've been riding for 1 h 5 min.");
    // Lost, or never known: said as such.
    expect(ask("what's my heart rate?", { hr: { status: "stale", lastRaw: 150, ageMs: 9000 } }).text).toBe("Heart rate signal lost.");
    expect(ask("how many watts am I doing?", { power: { status: "stale", lastRaw: 200, ageMs: 9000 } }).text).toBe("Power signal lost.");
    expect(ask("what's my heart rate?", { hr: { status: "missing" } }).text).toBe("I don't know your heart rate.");
    // Nothing the code can answer, a figure of another moment included.
    for (const question of ["should I eat something now?", "what's the capital of France?", "what was my max heart rate?"]) {
      expect(ask(question), question).toEqual({ text: "I can't answer that without an AI model. Reserve 75%.", unanswered: true });
    }
    expect(ask("je dois manger ?", { language: "fr" }).text).toBe("Je ne peux pas répondre à ça sans modèle d’IA. Réserve à 75 %.");
  });

  it("keeps rider names out of a free question", () => {
    const now = Date.now();
    const r = prepareAnswer("where is Zed Rider from?", {
      ...base,
      nowMs: now,
      rivals: { updatedAtMs: now, source: "sauce", nearby: [{ id: "1", name: "Zed Rider", firstName: "Zed", lastName: "Rider", gapS: 2 } as never] },
    });
    if (r.kind !== "ready" || r.request.kind !== "free") throw new Error();
    expect(r.request.facts.question).toBe("where is the rider from?");
  });

  it("turns a yes into an ease-off when the heart rate is too high for the power", () => {
    // Riding easy (200 W, 80 % of CP) with the heart rate usually seen at CP.
    const easy = { ...base, power: ok(200), avg30s: 200, avg3min: 200, avg5min: 195, hr: ok(168) };
    const r = prepareAnswer("can I attack?", easy);
    if (r.kind !== "ready" || r.request.kind !== "attack") throw new Error();
    expect(r.request.facts.verdict).toBe("no");
    expect(r.quickText).toBe("No: heart rate too high for this power, ease off and drink.");
    expect(buildMessage(r.request)).toContain("CAUTION:");
    const status = prepareAnswer("how am I doing?", easy);
    if (status.kind !== "ready") throw new Error();
    expect(status.quickText).toMatch(/^Heart rate too high for this power/);
  });

  it("lets a race finale reach the highest heart rate, but not a ride", () => {
    const hot = { ...base, hr: ok(186) };
    const race = prepareAnswer("how long can I hold this?", hot);
    const ride = prepareAnswer("how long can I hold this?", { ...hot, mode: "ride" });
    if (race.kind !== "ready" || ride.kind !== "ready" || race.request.kind !== "hold" || ride.request.kind !== "hold") throw new Error();
    expect(race.request.facts.verdict).toBe("go");
    expect(ride.request.facts.verdict).toBe("no");
  });
});

describe("validateCoachRequest: rider and live facts", () => {
  const request = () => {
    const r = prepareAnswer("how am I doing?", base);
    if (r.kind !== "ready") throw new Error();
    return JSON.parse(JSON.stringify(r.request)) as Record<string, unknown> & { rider?: Record<string, unknown>; live?: Record<string, unknown> };
  };

  it("drops unknown fields in the context", () => {
    const r = request();
    r.rider!.name = "Someone";
    r.rider!.rides = [{ startMs: 1 }];
    r.live!.lat = 45.1;
    const clean = validateCoachRequest(r);
    expect(clean.rider).not.toHaveProperty("name");
    expect(clean.rider).not.toHaveProperty("rides");
    expect(clean.live).not.toHaveProperty("lat");
  });

  it.each([
    ["rider", "cpW", 5000],
    ["rider", "weightKg", 10],
    ["rider", "hrAtCp", 400],
    ["rider", "form", "exhausted"],
    ["rider", "weekHours", 200],
    ["live", "hr", 400],
    ["live", "gradePct", 60],
    ["live", "balancePercent", 150],
    ["live", "lost", ["power", "power"]],
    ["live", "lost", ["gps"]],
  ])("rejects %s.%s = %j", (part, key, value) => {
    const r = request();
    (r[part] as Record<string, unknown>)[key] = value;
    expect(() => validateCoachRequest(r)).toThrow();
  });

  it("rejects an unknown mode and a missing required rider fact", () => {
    expect(() => validateCoachRequest({ ...request(), mode: "training" })).toThrow();
    const r = request();
    delete r.rider!.cpW;
    expect(() => validateCoachRequest(r)).toThrow();
  });

  it("still accepts an older client that sends no context", () => {
    const r = request();
    delete r.rider;
    delete r.live;
    delete r.mode;
    const clean = validateCoachRequest(r);
    expect(clean.rider).toBeUndefined();
    expect(buildMessage(clean)).not.toContain("Context:");
  });

  it("validates the new kinds", () => {
    const hold = { kind: "hold", facts: { verdict: "go", powerW: 240, current: true, durationS: 1200, maxPowerW: 263, durationAssumed: true } };
    expect(validateCoachRequest(hold).facts).toEqual(hold.facts);
    expect(() => validateCoachRequest({ ...hold, facts: { ...hold.facts, verdict: "maybe" } })).toThrow();
    expect(() => validateCoachRequest({ kind: "zone", facts: { powerW: 200, zone: 2.5 } })).toThrow();
    expect(() => validateCoachRequest({ kind: "zone", facts: { powerW: 200, zone: 7 } })).toThrow();
    const free = { kind: "free", facts: { question: "should I eat?", maxPower1minW: 500, maxPower5minW: 300, maxPower20minW: 263 } };
    expect(validateCoachRequest(free).facts).toEqual(free.facts);
    expect(() => validateCoachRequest({ ...free, facts: { ...free.facts, question: "<script>" } })).toThrow();
    expect(() => validateCoachRequest({ ...free, facts: { ...free.facts, question: "" } })).toThrow();
    expect(() => validateCoachRequest({ ...free, facts: { ...free.facts, question: "a".repeat(161) } })).toThrow();
  });

  it("fits a full request in the server's body limit", () => {
    const r = prepareAnswer(`${"é".repeat(150)}?`, { ...base, language: "fr" });
    if (r.kind !== "ready") throw new Error();
    expect(Buffer.byteLength(JSON.stringify(r.request))).toBeLessThan(2048);
  });
});

describe("prompt context", () => {
  it("compares a power with the rider's best efforts", () => {
    expect(compareWithBests(300, rider)).toBe("300 W is above your 20 min best (265 W), below your 5 min best (320 W)");
    expect(compareWithBests(318, rider)).toBe("318 W is your 5 min best (320 W)");
    expect(compareWithBests(1000, rider)).toBe("1000 W is above your 5 s best (900 W)");
    expect(compareWithBests(300, { ...rider, best5sW: undefined, best1minW: undefined, best5minW: undefined, best20minW: undefined })).toBeUndefined();
  });

  it("describes the rider and the ride, with the heart rate against what is usual", () => {
    const r = prepareAnswer("how am I doing?", { ...base, gradePct: 4.2, hrDriftPct: 3 });
    if (r.kind !== "ready") throw new Error();
    const lines = buildContext(r.request);
    expect(lines).toContain("Session: a race.");
    expect(lines).toContain(
      "Rider: critical power 250 W (3.6 W/kg), reserve 20 kJ; best efforts 5 s 900 W, 1 min 450 W, 5 min 320 W, 20 min 265 W.",
    );
    expect(lines).toContain("Training: last 7 days 4 rides, 6 h, 180 km; last 28 days 22 h; last hard ride 3 days ago; freshness normal.");
    expect(lines).toContain("Now: 240 W now; 30 s 240 W; 3 min 235 W; zone 4 threshold, 94% of critical power; reserve 75%, falling 2 points a minute.");
    expect(lines).toContain("Heart rate: 150 bpm; 91% of the 165 bpm usual at critical power; highest ever seen 190 bpm; drift +3% since minutes 5 to 10.");
    expect(lines).toContain("Ride: cadence 90 rpm, speed 36 km/h, gradient 4.2% over the last 200 m, 30 min 0 s ridden, 18 km done, 9 km to go, about 15 min 0 s (at the current speed) to go.");
  });

  it("keeps the context short for narrow questions", () => {
    const r = prepareAnswer("can I attack?", base);
    if (r.kind !== "ready") throw new Error();
    const lines = buildContext(r.request);
    // A normal week does not change an attack: no training line. Races do.
    expect(lines.some((l) => l.startsWith("Training:"))).toBe(false);
    expect(lines.some((l) => l.startsWith("Races ridden"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Comparison:"))).toBe(true);
    const tired = prepareAnswer("can I attack?", { ...base, rider: { ...rider, form: "tired", daysSinceHard: 1 } });
    if (tired.kind !== "ready") throw new Error();
    expect(buildContext(tired.request)).toContain("Training: freshness tired (recent training heavier than usual); last hard ride 1 day ago.");
  });

  it("speaks of a ride without a finish and flags a thin profile", () => {
    const r = prepareAnswer("how am I doing?", { ...base, mode: "ride", rider: { ...rider, profileRides: 2, newestRideDays: 90 } });
    if (r.kind !== "ready") throw new Error();
    const lines = buildContext(r.request);
    expect(lines[0]).toBe("Session: a ride, no finish line.");
    expect(lines).toContain("Note: the profile rests on 2 rides, the newest 90 days old: it may be off.");
    expect(lines.join("\n")).not.toMatch(/to go|Races ridden/);
  });

  it("keeps the system prompt short and stating the rules", () => {
    for (const lang of ["en", "fr"] as const) {
      const p = systemPrompt(lang);
      expect(p).toContain("35 words at most");
      expect(p).toContain("CAUTION");
      expect(p.length).toBeLessThan(2600);
    }
  });
});
