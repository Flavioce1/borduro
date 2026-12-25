import { describe, expect, it } from "vitest";
import { readable, readableQuestion } from "../src/coach/heard";

describe("readable", () => {
  it("removes what a rider out of breath adds", () => {
    expect(readable("Euh... je... je peux attaquer ?")).toBe("je peux attaquer ?");
    expect(readable("um, how far, how far to the top?")).toBe("how far to the top?");
    expect(readable("Can I, uh... can I go?")).toBe("can i go?");
  });

  it("keeps two numbers that follow each other", () => {
    expect(readable("+80 W for 2 2 min")).toBe("+80 w for 2 2 min");
  });

  it("repairs words the speech recognizer takes for others", () => {
    expect(readable("Je peux faire 300 ouates 2 minutes ?")).toBe("je peux faire 300 w 2 minutes ?");
    expect(readable("Can I do 300 what's for 5 minutes?")).toBe("can i do 300 w for 5 minutes?");
    expect(readable("Am I over fresh hold?")).toBe("am i over threshold?");
    expect(readable("Là je suis au seul ou au-dessus ?")).toBe("la je suis au seuil ou au-dessus ?");
    expect(readable("Je suis bien en zone de ?")).toBe("je suis bien en zone 2 ?");
  });

  it("repairs a unit heard as another word, after a number only", () => {
    expect(readable("Je baisse de 30 mois ?")).toBe("je baisse de 30 w ?");
    expect(readable("20 boîtes de pluie ?")).toBe("20 w de plus ?");
    expect(readable("Je bouche le trou à 350 h ?")).toBe("je bouche le trou a 350 w ?");
    expect(readable("350 watts per minute?")).toBe("350 w for 1 min?");
    expect(readable("ça fait un mois")).toContain("mois");
    expect(readable("pendant 2 h")).toBe("pendant 2 h");
  });

  it("joins a short question cut in two by a breath", () => {
    expect(readableQuestion("La montée dure. Combien de temps ?")).toBe("la montee dure combien de temps ?");
    expect(readableQuestion("How hard. Can I go for 5 minutes?")).toBe("how hard can i go for 5 minutes?");
    expect(readableQuestion("Il reste. 3 km, j'attaque ?")).toBe("il reste 3 km, j'attaque ?");
    expect(readableQuestion("They look really tired over there. Do I go now?")).toContain("there. do");
    expect(readable("He looks fine. Chest hurts.")).toBe("he looks fine. chest hurts.");
  });

  it("keeps a scene apart from the question that follows it", () => {
    for (const text of ["They look tired. Do I go?", "He's fading. Time to go?", "Ils sont cuits. On y va ?", "C'est plat. J'attaque ?"]) {
      expect(readableQuestion(text), text).toContain(". ");
    }
  });

  it("leaves the same words alone where they make sense", () => {
    expect(readable("je suis au seul endroit plat")).toContain("au seul endroit");
    expect(readable("the old climb")).toBe("the old climb");
    expect(readable("can I hop on his wheel?")).toContain("hop on");
    expect(readable("il faut quoi pour le suivre ?")).toContain("il faut quoi");
    expect(readable("il va venir avec nous ?")).toContain("venir");
    expect(readable("Jacques est fort ?")).toContain("jacques est fort");
  });

  it("joins a power cut in two numbers, and leaves a range alone", () => {
    expect(readable("Can I do 300 20 watts?")).toBe("can i do 320 watts?".replace("watts", "w"));
    expect(readable("je peux tenir 1 200 W ?")).toBe("je peux tenir 1200 w ?");
    expect(readable("250-300 W")).toBe("250-300 w");
  });

  it("writes halves and quarters of an hour as minutes", () => {
    expect(readable("pendant une demi-heure")).toBe("pendant 30 min");
    expect(readable("for half an hour")).toBe("for 30 min");
    expect(readable("un quart d'heure")).toBe("15 min");
    expect(readable("three quarters of an hour")).toBe("45 min");
    expect(readable("2 km et demi")).toBe("2.5 km");
  });
});
