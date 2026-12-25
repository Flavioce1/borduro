import { describe, expect, it } from "vitest";
import { parseQuestion, type Intent } from "../src/coach/questions";
import { prepareAnswer, type AnswerContext } from "../src/coach/answer";
import { faithful } from "../src/coach/guard";
import { validateCoachRequest } from "../src/coach/request";
import { buildMessage } from "../src/coach/prompt";

describe("parseQuestion", () => {
  it("understands attack questions", () => {
    expect(parseQuestion("can I attack?")).toEqual({ intent: "attack" });
    expect(parseQuestion("Should I go now?")).toEqual({ intent: "attack" });
    expect(parseQuestion("can I go?")).toEqual({ intent: "attack" });
    expect(parseQuestion("time to sprint?")).toEqual({ intent: "attack" });
    // The effort of the moment, not a harder one: a yes or no about the power now.
    expect(parseQuestion("can I make it to the line?")).toEqual({ intent: "hold" });
    expect(parseQuestion("is it time to go?")).toEqual({ intent: "attack" });
    expect(parseQuestion("Can I go at 350 W?")).toEqual({ intent: "attack", targetPower: 350 });
    expect(parseQuestion("can I hold 350 W for 2 min?")).toEqual({ intent: "attack", targetPower: 350, durationS: 120 });
    expect(parseQuestion("+80 W for 2 min?")).toEqual({ intent: "attack", deltaPower: 80, durationS: 120 });
    expect(parseQuestion("320 W for 1 min 30")).toEqual({ intent: "attack", targetPower: 320, durationS: 90 });
    expect(parseQuestion("+60 W for 45 s")).toEqual({ intent: "attack", deltaPower: 60, durationS: 45 });
    expect(parseQuestion("100 watts more, 4.5 km to go")).toEqual({
      intent: "attack",
      deltaPower: 100,
      remainingKm: 4.5,
    });
  });

  it("understands how long or how hard the rider can keep going", () => {
    expect(parseQuestion("how long can I hold this?")).toEqual({ intent: "hold" });
    expect(parseQuestion("How long can I keep this up?")).toEqual({ intent: "hold" });
    expect(parseQuestion("how long can I hold 300 W?")).toEqual({ intent: "hold", targetPower: 300 });
    expect(parseQuestion("how hard can I keep going?")).toEqual({ intent: "hold", horizon: true });
    expect(parseQuestion("how hard can I go for 3 min?")).toEqual({ intent: "hold", durationS: 180, horizon: true });
    expect(parseQuestion("what power can I hold for an hour?")).toEqual({ intent: "hold", durationS: 3600, horizon: true });
    expect(parseQuestion("how much longer can I keep this?")).toEqual({ intent: "hold" });
    expect(parseQuestion("I'm at 38 km/h, can I attack?").remainingKm).toBeUndefined();
    expect(parseQuestion("combien de temps je peux tenir ?")).toEqual({ intent: "hold" });
    expect(parseQuestion("je tiens combien à 280 W ?")).toEqual({ intent: "hold", targetPower: 280 });
    expect(parseQuestion("quelle puissance je peux tenir pendant 20 min ?")).toEqual({ intent: "hold", durationS: 1200, horizon: true });
    expect(parseQuestion("jusqu'où je peux pousser pendant une heure ?")).toEqual({ intent: "hold", durationS: 3600, horizon: true });
    // With a power and a duration, it stays an attack question: the answer is a yes or no.
    expect(parseQuestion("can I hold 300 W for 20 min?")).toEqual({ intent: "attack", targetPower: 300, durationS: 1200 });
  });

  it("understands zone questions", () => {
    expect(parseQuestion("am I in the right zone?")).toEqual({ intent: "zone" });
    expect(parseQuestion("am I in zone 2?")).toEqual({ intent: "zone", zone: 2 });
    expect(parseQuestion("is this endurance pace?")).toEqual({ intent: "zone", zone: 2 });
    expect(parseQuestion("am I going too hard?")).toEqual({ intent: "zone" });
    expect(parseQuestion("est-ce que je suis au seuil ?")).toEqual({ intent: "zone", zone: 4 });
    expect(parseQuestion("je roule trop fort ?")).toEqual({ intent: "zone" });
    expect(parseQuestion("Z3?")).toEqual({ intent: "zone", zone: 3 });
  });

  it("takes \"stay in zone 2\" for a zone, not for staying in the group", () => {
    for (const question of ["Should I stay in zone 2?", "Can I stay in zone 4 for 20 minutes?", "stay in Z3?"]) {
      expect(parseQuestion(question).intent, question).toBe("zone");
    }
    expect(parseQuestion("Do I stay in or go across?").intent).toBe("bridge");
  });

  it("reads a power increase in several forms", () => {
    expect(parseQuestion("+80 W")).toEqual({ intent: "attack", deltaPower: 80 });
    expect(parseQuestion("+80 watts?")).toEqual({ intent: "attack", deltaPower: 80 });
    expect(parseQuestion("80 W more?")).toEqual({ intent: "attack", deltaPower: 80 });
    expect(parseQuestion("another 50 W for a bit?")).toEqual({ intent: "attack", deltaPower: 50 });
    expect(parseQuestion("an extra 40 watts")).toEqual({ intent: "attack", deltaPower: 40 });
  });

  it("reads 'plus 80 watts' as an increase, not as a target of 80 W", () => {
    const more = ["can I go plus 80 watts?", "can I add 80 watts?", "can I go up by 80 W?", "can I push 80 watts above?", "je peux faire plus 80 watts ?", "je peux ajouter 80 watts ?", "je peux monter de 80 watts ?"];
    for (const q of more) expect(parseQuestion(q), q).toEqual({ intent: "attack", deltaPower: 80 });
    expect(parseQuestion("can I hold plus 50 watts for 3 minutes?")).toEqual({ intent: "attack", deltaPower: 50, durationS: 180 });
    const less = ["80 watts less, is it enough?", "can I drop by 80 watts?", "80 W de moins, ça suffit ?", "je peux baisser de 80 watts ?"];
    for (const q of less) expect(parseQuestion(q), q).toEqual({ intent: "attack", deltaPower: -80 });
    const target = ["je peux monter à 300 watts ?", "300 W au plus ?", "au plus 300 W ?", "can I hold up to 300 W?", "can I hold 250-300 W?"];
    for (const q of target) expect(parseQuestion(q), q).toEqual({ intent: "attack", targetPower: 300 });
  });

  it("takes a distance for the finish only when the question says so", () => {
    const finish = ["last 3 km, can I sprint?", "3 km from the finish, can I go?", "finish in 3 km, can I attack?", "il reste 3 km, j'attaque ?", "encore 3 km, je peux attaquer ?", "3 derniers km, je sprinte ?", "à 3 km de l'arrivée, j'attaque ?"];
    for (const q of finish) expect(parseQuestion(q), q).toMatchObject({ remainingKm: 3 });
    const other = ["the climb is 3 km long, can I do 300 W?", "can I do 320 W for 1 km?", "can I attack in 2 km?", "I've done 20 km, can I attack?", "la bosse fait 3 km, je peux faire 300 W ?", "encore 3 km de montée, je peux attaquer ?", "je peux attaquer dans 2 km ?"];
    for (const q of other) expect(parseQuestion(q).remainingKm, q).toBeUndefined();
  });

  it("reads durations in several forms", () => {
    expect(parseQuestion("400 W for 90 s").durationS).toBe(90);
    expect(parseQuestion("400 W for 90 sec").durationS).toBe(90);
    expect(parseQuestion("400 W for 90 seconds").durationS).toBe(90);
    expect(parseQuestion("400 W for 2 minutes").durationS).toBe(120);
    expect(parseQuestion("400 W for 1.5 min").durationS).toBe(90);
    expect(parseQuestion("400 W for 2 min 30").durationS).toBe(150);
    expect(parseQuestion("400 W for 2 minutes and 30 seconds").durationS).toBe(150);
    expect(parseQuestion("400 W for 2:30").durationS).toBe(150);
  });

  it("does not read a distance or power as seconds after minutes", () => {
    expect(parseQuestion("350 W for 2 min 5 km to go")).toEqual({
      intent: "attack",
      targetPower: 350,
      durationS: 120,
      remainingKm: 5,
    });
    expect(parseQuestion("sprint with 500 m to go")).toEqual({ intent: "attack", remainingKm: 0.5 });
  });

  it("reads the remaining distance without taking it as an intent", () => {
    expect(parseQuestion("5 km to go")).toEqual({ intent: "unknown", remainingKm: 5 });
    expect(parseQuestion("can I attack, 3 kilometers left?")).toEqual({ intent: "attack", remainingKm: 3 });
    expect(parseQuestion("10k to go, how am I doing?")).toEqual({ intent: "status", remainingKm: 10 });
  });

  it("understands status questions", () => {
    expect(parseQuestion("how am I doing?").intent).toBe("status");
    expect(parseQuestion("how much left in the tank?").intent).toBe("status");
    expect(parseQuestion("what's my reserve").intent).toBe("status");
    expect(parseQuestion("How’s my W' balance?").intent).toBe("status");
    expect(parseQuestion("how am I doing with 5 km to go?").intent).toBe("status");
    expect(parseQuestion("can you tell me how I'm doing?").intent).toBe("status");
  });

  it("reads a short question said after its scene, not the scene", () => {
    const attack = [
      "They look tired. Do I go?", "The guy ahead is tired. Do I go?", "He's fading. Time to go?", "Everyone's tired. Is now the time?", "They look tired. Attack?",
      "Ils sont cuits. J'y vais ?", "Ils sont cuits. On y va ?", "Le groupe est cuit. C'est le moment ?", "La bosse est raide. J'attaque ?", "C'est plat. J'attaque ?",
      // The power of the moment, not the one to attack at.
      "Je fais 250 watts. J'attaque ?",
    ];
    for (const q of attack) expect(parseQuestion(q), q).toEqual({ intent: "attack" });
    for (const q of ["I've burned my matches. Do I follow?", "He attacked. Follow?", "Le mec devant. Je peux le rattraper ?"]) expect(parseQuestion(q).intent, q).toBe("bridge");
    for (const q of ["500 m. Sprint now?", "500 mètres. Je sprinte ?"]) expect(parseQuestion(q), q).toEqual({ intent: "attack", remainingKm: 0.5 });
    expect(parseQuestion("5 km. Quelle puissance ?")).toMatchObject({ intent: "hold", remainingKm: 5 });
  });

  it("reads the question when its scene comes after it", () => {
    const attack = [
      "Do I go? They look tired.", "Should I attack now? They all look really tired to me.", "J'y vais ? Ils sont cuits.", "J'y vais ? Il est cuit.",
      "J'attaque ? C'est plat.", "J'attaque ? La bosse est raide.", "On y va ? Le groupe a l'air fatigué.",
    ];
    for (const q of attack) expect(parseQuestion(q), q).toEqual({ intent: "attack" });
    for (const q of ["Je le suis ? Il est parti.", "Je saute ? Ils sont à 10 secondes."]) expect(parseQuestion(q), q).toEqual({ intent: "bridge" });
    for (const q of ["Do I sprint? 300 meters.", "Je peux y aller ? 300 mètres."]) expect(parseQuestion(q), q).toEqual({ intent: "attack", remainingKm: 0.3 });
    // What follows may be the question itself, or the end of it.
    expect(parseQuestion("Can I attack? How long can I hold it?").intent).toBe("hold");
    expect(parseQuestion("How hard can I go? For 5 minutes.")).toMatchObject({ intent: "hold", durationS: 300 });
  });

  it("reads the question when the rider says after it how they are, or what they see", () => {
    const attack = [
      "Can I attack? I'm tired.", "Can I attack? I feel good.", "Do I sprint? I still have legs.", "Should I go now? I've got nothing left.",
      "Can I attack? I think he's cooked.", "J'attaque ? Je suis cuit.", "J'y vais ? J'ai plus de jambes.", "Je sprinte ? Je me sens bien.",
      "J'attaque ? Je crois qu'ils sont cuits.",
    ];
    for (const q of attack) expect(parseQuestion(q), q).toEqual({ intent: "attack" });
    for (const q of ["Do I follow? I'm cooked.", "Je fais le pont ? J'ai mal aux jambes."]) expect(parseQuestion(q), q).toEqual({ intent: "bridge" });
    for (const q of ["Can I hold this? I'm dying.", "Je tiens ça ? Je suis fatigué."]) expect(parseQuestion(q), q).toEqual({ intent: "hold" });
    for (const q of ["How far to the top? I'm tired.", "C'est encore loin ? Je suis cuit."]) expect(parseQuestion(q), q).toEqual({ intent: "ahead" });
    expect(parseQuestion("Marie est forte ? Je suis cuit.").intent).toBe("rival");
    // Cut before its end, the question goes on in the second sentence.
    expect(parseQuestion("How long? I can hold this for.").intent).toBe("hold");
  });

  it("takes waiting for the sprint for an attack to time, waiting for riders for a group question", () => {
    for (const q of ["should I wait for the sprint?", "wait for the final climb?", "do I wait for the last kilometer?", "j'attends le sprint ?", "j'attends la dernière bosse ?", "j'attaque ou j'attends la montée ?"]) {
      expect(parseQuestion(q).intent, q).toBe("attack");
    }
    for (const q of ["should I wait for the group behind?", "should I wait?", "j'attends les autres ?", "j'attends le groupe ?"]) {
      expect(parseQuestion(q).intent, q).toBe("bridge");
    }
  });

  it("understands bridge, rival and peloton questions", () => {
    expect(parseQuestion("should I bridge to the group ahead?").intent).toBe("bridge");
    expect(parseQuestion("stay here or jump across?").intent).toBe("bridge");
    expect(parseQuestion("can I close the gap?").intent).toBe("bridge");
    expect(parseQuestion("should I go across?").intent).toBe("bridge");
    expect(parseQuestion("how strong is the rider ahead?").intent).toBe("rival");
    expect(parseQuestion("who's in front?").intent).toBe("rival");
    expect(parseQuestion("is the guy in front stronger than me?").intent).toBe("rival");
    expect(parseQuestion("who is cracking?").intent).toBe("peloton");
    expect(parseQuestion("who's the strongest around me?").intent).toBe("peloton");
    expect(parseQuestion("how are the others doing?").intent).toBe("peloton");
  });

  it("reads the French ways to ask whether to follow", () => {
    const follow = [
      "Il attaque, faut suivre ?", "Ils attaquent, faut suivre ?", "Ils sont partis. Il faut suivre ?", "Faut que je suive ?", "Je dois suivre ?", "Je peux suivre ?",
      "On suit ?", "Je dois les suivre ?", "J'y vais avec eux ?", "Il part, je pars avec lui ?", "Je dois partir avec elle ?",
    ];
    for (const q of follow) expect(parseQuestion(q).intent, q).toBe("bridge");
    // Not about the rider who asks, or not about following anyone.
    for (const q of ["Ils vont tous suivre ?", "Il peut suivre ?", "Je peux suivre ce rythme ?"]) expect(parseQuestion(q).intent, q).not.toBe("bridge");
  });

  it("does not take the time left in the race, or to recover, for the time an effort can last", () => {
    const other = [
      "how long to the finish?", "how long until the finish line?", "how many minutes left?", "how much time left?", "how long left in the race?",
      "how much longer to the finish?", "il reste combien de temps ?", "il reste combien de minutes ?", "combien de temps il reste ?",
      "combien de temps avant l'arrivée ?", "combien de temps il reste avant la ligne ?",
      "how long until my reserve is full?", "how long to recover?", "how long do I need to recover?", "how long will it take to recover?", "combien de temps pour récupérer ?", "combien de temps pour recharger ma réserve ?",
      "can I recover before the sprint?", "will I recover before the next climb?", "je récupère avant le sprint ?", "je peux récupérer avant la bosse ?",
    ];
    for (const q of other) expect(parseQuestion(q).intent, q).toBe("unknown");
    const hold = [
      "how long have I got left at this pace?", "how long can I hold this to the finish?", "how much longer?", "how long before I blow?",
      "il me reste combien de temps à ce rythme ?", "combien de temps il me reste avant d'exploser ?", "combien de temps je tiens ?",
      "combien de temps je peux tenir avant de récupérer ?",
    ];
    for (const q of hold) expect(parseQuestion(q).intent, q).toBe("hold");
  });

  it("does not guess an unknown question", () => {
    expect(parseQuestion("what time is it").intent).toBe("unknown");
    expect(parseQuestion("can you hear me?").intent).toBe("unknown");
    expect(parseQuestion("is it going to rain?").intent).toBe("unknown");
    expect(parseQuestion("let's go").intent).toBe("unknown");
    expect(parseQuestion("3.5 W/kg for 5 minutes?")).toEqual({ intent: "unknown", durationS: 300 });
  });
});

const model = { cp: 200, wPrime: 20000 };
const ok = { status: "ok" as const, value: 210 };
// 36 km/h = 10 m/s; 8000 m = 800 s
const ctx = { model, power: ok, balanceJ: 16000, avg30s: 200, progress: { remainingM: 8000, speedKmh: 36 } };

describe("prepareAnswer", () => {
  it("attacks at +100 W over the 30 s average by default: 300 W for 160 s", () => {
    const r = prepareAnswer("can I attack?", ctx);
    expect(r.kind).toBe("ready");
    if (r.kind !== "ready" || r.request.kind !== "attack") throw new Error();
    expect(r.request.facts.targetPower).toBe(300);
    expect(r.request.facts.verdict).toBe("partial");
    expect(r.request.facts.attackSeconds).toBe(160);
    expect(r.quickText).toBe("Partly: 300 W for 2 min 40 s at most.");
  });

  it("does not say yes to an attack because the rider is coasting: the reserve counts", () => {
    const coasting = (question: string, balanceJ: number) => {
      const r = prepareAnswer(question, { ...ctx, balanceJ, avg30s: 60 });
      return r.kind === "ready" ? r.quickText : r.text;
    };
    expect(coasting("can I attack?", 0)).toBe("No: stay under 200 W to the finish.");
    expect(coasting("can I attack?", 1000)).toBe("Partly: 210 W for 1 min 40 s at most.");
    expect(coasting("can I attack?", 16_000)).toBe("Yes: you can hold 210 W to the finish.");
    // A number given is the rider's own.
    expect(coasting("+50 W?", 1000)).toBe("Yes: you can hold 110 W to the finish.");
  });

  it.each<[Intent, string]>([
    ["status", "Can I recover now? | should I recover? | can I rest now? | Je peux récupérer maintenant ? | Je me repose un peu ?"],
    ["status", "Is everything OK? | Is everything fine? | How's everything? | Is all OK? | Everything good? | Tout va bien ? | Tout est OK ?"],
    ["attack", "Do I give everything? | 200 metres, everything?"],
    ["peloton", "Who should I watch? | Je surveille qui ?"],
    ["rival", "Dupont est fort ? | Est-ce que Dupont est cuit ?"],
    ["bridge", "There's a gap of 8 seconds, do I go? | 8 secondes d'écart, j'y vais ? | ils sont 10 secondes devant, j'attaque ?"],
    ["bridge", "Ils sont à 10 secondes, j'y vais ? | Ils ont 10 secondes d'avance, j'attaque ? | Le groupe est à 10 secondes. J'y vais ? | J'ai 10 secondes de retard, j'y vais ?"],
    ["bridge", "They've got 10 seconds on me, do I go? | They're 10 seconds up, do I go? | The break has 20 seconds, do I go? | I'm 10 seconds back, do I go?"],
    // Heard right: the repairs of misheard words ("hope" for "hold", "faut" for "vaut") leave them alone.
    ["bridge", "Can I hop back on the group? | Can I hop up to them?"],
    ["hold", "Il faut quoi jusqu'à l'arrivée ? | What can I hope for two minutes?"],
    ["unknown", "Can I hope for a podium? | Il faut quoi ici ? | Il faut quoi exactement ?"],
    ["rival", "Il faut quoi Dupont ?"],
    // The gap is the rider's own.
    ["attack", "I've got a gap of 8 seconds, do I push? | I have 20 seconds on them, do I push? | J'ai 20 secondes d'avance, j'accélère ? | Ils sont à 20 secondes derrière, j'accélère ?"],
    // Not a gap: where the finish or the top is.
    ["attack", "Je suis à 2 minutes de l'arrivée, j'attaque ? | Le sommet est à 2 minutes, j'attaque ?"],
    ["attack", "Attack now or wait 2 minutes? | Je peux attaquer maintenant ou dans 5 minutes ? | Should I go in 30 seconds or now?"],
    // Later, or a reading of the moment: the model answers.
    ["unknown", "Can I attack in 5 minutes? | can I attack again in 2 minutes? | J'attaque dans 2 minutes ?"],
    ["unknown", "Should I attack in 2 km? | Do I sprint in 500 m? | Attack in 2 km? | J'attaque dans 2 km ? | Je sprinte dans 500 mètres ?"],
    ["attack", "Do I go now or in 2 km? | Can I attack with 2 km to go? | J'attaque maintenant ou dans 2 km ? | J'attaque dans les 2 derniers kilomètres ?"],
    ["unknown", "How's my cadence? | Elle est comment ma cadence ? | Am I pedaling too slow?"],
  ])("understands as %s: %s", (intent, questions) => {
    for (const question of questions.split(" | ")) expect(parseQuestion(question).intent, question).toBe(intent);
  });

  it("counts a power given from the threshold on the rider's critical power", () => {
    const said = (question: string, language: "en" | "fr" = "en") => {
      const r = prepareAnswer(question, { ...ctx, language });
      if (r.kind !== "ready") throw new Error(r.text);
      return r.quickText;
    };
    expect(said("can I hold 50 watts above my threshold for 2 minutes?")).toBe("Yes: you can hold 250 W for 2 min.");
    expect(said("could I ride 20 watts below FTP for 2 minutes?")).toBe("Yes: you can hold 180 W for 2 min.");
    expect(said("can I hold 50 watts more than my threshold for 2 minutes?")).toBe("Yes: you can hold 250 W for 2 min.");
    expect(said("how long can I hold 100 watts over critical power?")).toBe("About 2 and a half minutes at 300 W.");
    expect(said("je peux tenir 50 watts au-dessus de mon seuil pendant 2 minutes ?", "fr")).toBe("Oui : tu peux tenir 250 W pendant 2 min.");
    expect(said("je tiens 50 watts de plus que ma FTP pendant 2 minutes ?", "fr")).toBe("Oui : tu peux tenir 250 W pendant 2 min.");
    expect(said("combien de temps je tiens 100 watts au dessus du seuil ?", "fr")).toBe("Environ 2 min et demie à 300 W.");
  });

  it("uses the increase set by the user", () => {
    const r = prepareAnswer("can I attack?", { ...ctx, defaultDeltaW: 50 });
    if (r.kind !== "ready" || r.request.kind !== "attack") throw new Error();
    expect(r.request.facts.targetPower).toBe(250);
  });

  it("uses the distance given in the question", () => {
    const r = prepareAnswer("can I attack at 300 W, 1 km to go", ctx);
    if (r.kind !== "ready" || r.request.kind !== "attack") throw new Error();
    // 1000 m at 10 m/s = 100 s; 16000 J / 100 W = 160 s >= 100 s: sustainable
    expect(r.request.facts.verdict).toBe("go");
    expect(r.quickText).toBe("Yes: you can hold 300 W to the finish.");
  });

  it("refuses when the power signal is lost", () => {
    const r = prepareAnswer("can I attack?", { ...ctx, power: { status: "stale", ageMs: 6000, lastRaw: 250 } });
    expect(r).toEqual({ kind: "refuse", text: "No answer: power lost for 6 s." });
  });

  describe("without a finish it can count", () => {
    const answer = (question: string, extra: Partial<AnswerContext> = {}) => {
      const r = prepareAnswer(question, { ...ctx, progress: undefined, ...extra });
      if (r.kind !== "ready") throw new Error(r.text);
      return r;
    };
    /** Typed by the rider, with no speed to move it on. */
    const typed = { remainingM: 5000, speedKmh: 0, still: true };

    it("answers an attack from the reserve, and says that the finish is left out", () => {
      const r = answer("can I attack?");
      expect(r.request).toMatchObject({ kind: "hold", mode: "race", facts: { verdict: "partial", powerW: 300, holdS: 160 } });
      expect(r.quickText).toBe("Partly: 300 W for 2 min 40 s at most. Without your distance to go, this ignores the finish.");
      expect(answer("je peux attaquer ?", { language: "fr" }).quickText).toBe("Limite : 300 W pendant 2 min 40 s maximum. Sans la distance restante, je ne tiens pas compte de l’arrivée.");
    });

    it("misses the speed, not the distance, once the rider has said or typed it", () => {
      const note = "Without your speed, this ignores the finish.";
      expect(answer("5 km to go, can I attack?").note).toBe(note);
      expect(answer("can I attack?", { progress: typed }).note).toBe(note);
      expect(answer("il reste 5 km, je peux attaquer ?", { language: "fr" }).note).toBe("Sans ta vitesse, je ne tiens pas compte de l’arrivée.");
      const fromFile = { status: "stale", fileActive: true, ageMs: 30_000, lastRaw: 200 } as const;
      expect(answer("can I attack?", { progress: typed, power: fromFile }).note).toBe(`${note} Power read 30 s ago.`);
    });

    it("gives the model the distance just said, not one typed earlier that nothing moved on", () => {
      expect(answer("5 km to go, can I attack?", { progress: typed }).request.live?.remainingKm).toBe(5);
      expect(answer("can I attack?", { progress: typed }).request.live?.remainingKm).toBeUndefined();
    });

    it("lets the model phrase it, but not promise the finish", () => {
      const { request } = answer("can I attack?", { progress: typed });
      expect(faithful("You can hold 300 watts, but only for about 2 minutes 40.", request)).toBe(true);
      expect(faithful("Yes, 300 watts holds to the finish.", request)).toBe(false);
    });

    it("says nothing of the finish when it changes nothing", () => {
      // A duration in the question, a ride, a finish already passed.
      expect(answer("+100 W for 2 min?").quickText).toBe("Yes: you can hold 300 W for 2 min.");
      expect(answer("can I attack?", { mode: "ride" }).note).toBeUndefined();
      expect(answer("can I attack?", { progress: { remainingM: 0, speedKmh: 36 } }).quickText).toBe("Partly: 300 W for 2 min 40 s at most.");
      // A warning sign: the answer is the reason to ease off.
      const rider = { cpW: 200, wPrimeKJ: 20, profileRides: 3, weekRides: 2, weekHours: 2, weekKm: 60, monthHours: 8, monthKm: 240, hrAtCp: 170 };
      expect(answer("can I attack?", { hr: { status: "ok", value: 175 }, avg30s: 110, avg5min: 110, rider }).quickText).toBe("No: heart rate too high for this power, ease off and drink.");
    });
  });

  it("sends a question it does not recognize to the model as a free question", () => {
    const r = prepareAnswer("should I eat something now?", ctx);
    if (r.kind !== "ready" || r.request.kind !== "free") throw new Error();
    expect(r.request.facts.question).toBe("should I eat something now?");
    expect(r.request.facts.maxPower20minW).toBeGreaterThan(200);
  });

  it("answers an empty question with examples that it understands", () => {
    const r = prepareAnswer("@@@", ctx);
    if (r.kind !== "refuse") throw new Error();
    const examples = [...r.text.matchAll(/“([^”]+)”/g)].map((m) => m[1]!);
    expect(examples.length).toBe(4);
    expect(examples.map((e) => parseQuestion(e).intent)).toEqual(["attack", "status", "bridge", "rival"]);
  });

  it("answers status even without a distance", () => {
    const r = prepareAnswer("how am I doing?", { ...ctx, progress: undefined });
    if (r.kind !== "ready" || r.request.kind !== "status") throw new Error();
    expect(r.request.facts).toEqual({ balancePercent: 80, cp: 200, avg30s: 200, profileLikelyLow: false });
    expect(r.quickText).toBe("Reserve 80%.");
  });

  it("assesses an attack over a set duration even without a remaining distance", () => {
    // +80 W on 200 W = 280 W -> 80 W above CP -> 16000 / 80 = 200 s >= 120 s: go
    const r = prepareAnswer("+80 W for 2 min?", { ...ctx, progress: undefined });
    if (r.kind !== "ready" || r.request.kind !== "attack") throw new Error();
    expect(r.request.facts.verdict).toBe("go");
    expect(r.request.facts.targetDurationS).toBe(120);
    expect(r.quickText).toBe("Yes: you can hold 280 W for 2 min.");
    expect(buildMessage(r.request)).toContain("for 2 min 0 s");
  });

  it("passes a valid heart rate in the facts and the rider's week in the context", () => {
    const rider = { cpW: 250, wPrimeKJ: 20, profileRides: 30, weekRides: 4, weekHours: 6.5, weekKm: 185, monthHours: 20, monthKm: 600 };
    const r = prepareAnswer("how am I doing?", { ...ctx, hr: { status: "ok", value: 174.4 }, rider });
    if (r.kind !== "ready" || r.request.kind !== "status") throw new Error();
    expect(r.request.facts.hr).toBe(174);
    expect(r.request.live?.hr).toBe(174);
    const msg = buildMessage(validateCoachRequest(JSON.parse(JSON.stringify(r.request))));
    expect(msg).toContain("Heart rate: 174 bpm");
    expect(msg).toContain("185 km");
  });
});

describe("validateCoachRequest", () => {
  it("keeps only known facts (no raw data gets through)", () => {
    const r = prepareAnswer("how am I doing?", ctx);
    if (r.kind !== "ready") throw new Error();
    const sneaky = { ...r.request, facts: { ...r.request.facts, watts: [200, 300] }, fit: "..." };
    const clean = validateCoachRequest(JSON.parse(JSON.stringify(sneaky)));
    expect(clean).toEqual(r.request);
    expect(buildMessage(clean)).toContain("Energy reserve: 80%");
  });

  it("rejects an out-of-range value or an unknown type", () => {
    expect(() => validateCoachRequest({ kind: "status", facts: { balancePercent: 50, cp: 99999, profileLikelyLow: false } })).toThrow();
    expect(() => validateCoachRequest({ kind: "other", facts: {} })).toThrow();
    expect(() => validateCoachRequest("text")).toThrow();
  });
});

describe("questions that have nothing to do with the race", () => {
  it.each([
    "donne-moi une recette de crêpes", "give me a pancake recipe", "tell me a joke", "raconte-moi une blague", "set a timer for five minutes",
    "mets un minuteur de dix minutes", "turn off the lights", "éteins la lumière du salon", "quelle est la capitale de l'Italie ?",
    "why am I so slow?", "pourquoi je suis si lent ?", "ça fait combien de temps que je roule ?",
  ])("decides nothing for %s", (question) => {
    expect(parseQuestion(question).intent).toBe("unknown");
  });

  it.each([
    ["give me the power I can hold for five minutes", "hold"], ["donne-moi les watts que je peux tenir cinq minutes", "hold"],
    ["can I attack now?", "attack"], ["j'attaque maintenant ?", "attack"],
  ])("still answers %s", (question, intent) => {
    expect(parseQuestion(question).intent).toBe(intent);
  });
});
