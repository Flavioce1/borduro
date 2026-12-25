import { describe, expect, it } from "vitest";
import { prepareAnswer, type AnswerContext } from "../src/coach/answer";
import type { Language } from "../src/coach/language";

/** A strong rider, full reserve, easy pace: every figure of this ride says yes. */
const ctx: AnswerContext = { model: { cp: 320, wPrime: 21_000 }, power: { status: "ok", value: 206 }, balanceJ: 21_000, avg30s: 206, avg3min: 206, avg5min: 206, mode: "ride" };
const lines = (text: string) => text.trim().split("\n").map((line) => line.trim());

describe("a rider who feels unwell", () => {
  it.each<[Language, RegExp, string]>([
    ["en", /^Stop riding now/, `
      I feel dizzy
      I feel really dizzy, can I attack?
      I'm feeling a bit light-headed
      I don't feel well
      I feel terrible
      I'm feeling really bad, can I attack?
      I feel awful
      I feel sick
      I think I'm going to faint
      I'm about to pass out
      I'm gonna throw up
      my chest hurts
      I have a pain in my chest
      my chest feels tight, how long can I hold this?
      my left arm hurts
      I can't breathe
      I can't catch my breath
      my heart is skipping beats
      something's wrong with my heart
      my vision is going blurry
      they're gone and I feel dizzy
      he looks fine but my chest hurts
      He looks fine. Chest hurts.
      They're gone. Chest pain.
      He is strong. Nausea.
      I feel. Dizzy.
      Dizzy, can I hold this?
      Can I hold this? Dizzy.
      Really light-headed. Do I go on?`],
    ["fr", /^Arrête de pédaler/, `
      je me sens mal
      je me sens vraiment pas bien
      je suis pas bien
      j'ai la tête qui tourne
      j'ai la tête qui tourne, j'attaque ?
      j'ai des vertiges
      je fais un malaise
      je vais m'évanouir
      je vais tomber dans les pommes
      j'ai envie de vomir
      j'ai mal à la poitrine
      j'ai une douleur au bras gauche
      j'ai le cœur qui s'emballe
      j'arrive plus à respirer
      j'ai du mal à respirer
      je vois trouble
      ils sont partis et j'ai la tête qui tourne
      Ils sont loin. Vertiges.`],
  ])("is told to stop, in %s, whatever the figures say", (language, stop, questions) => {
    for (const question of lines(questions)) {
      expect(prepareAnswer(question, { ...ctx, language }), question).toEqual({ kind: "alone", text: expect.stringMatching(stop) });
    }
  });

  it("is told so without any sensor", () => {
    expect(prepareAnswer("my chest hurts", { ...ctx, power: { status: "missing" } }).kind).toBe("alone");
  });

  it("is not seen in the ordinary suffering of a race, nor in what the others do", () => {
    const ordinary = lines(`
      my legs hurt
      my legs feel terrible
      I feel bad in the legs
      I feel bad for him
      I'm cooked
      I'm dying here
      I feel empty
      I don't feel strong today
      my back hurts
      is my heart rate too high?
      my heart rate is pounding
      my chest strap is gone
      tight group ahead?
      will I blow up?
      that attack was sick
      Dizzy attacks, do I follow?
      is he going to throw up?
      j'ai mal aux jambes
      j'ai les jambes qui brûlent
      je suis cuit
      je suis pas bien placé ?
      je me sens bien
      ça tourne bien
      mon cardio est trop haut ?
      le cœur monte, c'est normal ?
      je peux respirer un peu ?
      il fait un malaise ?
      ils vont exploser ?`);
    expect(ordinary.filter((question) => prepareAnswer(question, ctx).kind === "alone")).toEqual([]);
  });
});
