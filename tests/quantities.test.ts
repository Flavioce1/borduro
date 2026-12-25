import { describe, expect, it } from "vitest";
import { readable } from "../src/coach/heard";
import { readDurationS, readPower, readRemainingKm, readZone } from "../src/coach/quantities";

const power = (text: string) => readPower(readable(text));
const duration = (text: string) => readDurationS(readable(text));
const remaining = (text: string) => readRemainingKm(readable(text));
const zone = (text: string) => readZone(readable(text));

describe("readPower", () => {
  it("reads a hundred half in digits, or misspelled by the recognizer", () => {
    expect(power("3 cent cinquante watts sur une minute")).toEqual({ targetPower: 350 });
    expect(power("Trocent vingt watts trente secondes")).toEqual({ targetPower: 320 });
    expect(power("Not 20 watts off, yeah?")).toEqual({ deltaPower: -20 });
  });

  it("reads a power said in words or without its unit", () => {
    expect(power("can I hold three twenty?")).toEqual({ targetPower: 320 });
    expect(power("je peux tenir trois cent vingt watts ?")).toEqual({ targetPower: 320 });
    expect(power("300 for 2 min?")).toEqual({ targetPower: 300 });
    expect(power("is 250 okay for the whole climb?")).toEqual({ targetPower: 250 });
    for (const text of ["Is 280 too much?", "280, too much?", "Is 280 sustainable?", "280, c'est trop ?", "C'est trop, 280 ?", "C'est trop dur 280 ?", "280, ça passe ?", "280 ça tient ?"]) {
      expect(power(text), text).toEqual({ targetPower: 280 });
    }
  });

  it("reads thousands written with a comma or any space", () => {
    for (const text of ["1,200 watts for 10 s", "1 200 W", "1\u00a0200\u00a0W", "1\u202f200 watts"]) expect(power(text), text).toEqual({ targetPower: 1200 });
  });

  it("does not take a power per kilo for a power", () => {
    for (const text of ["10 W/kg", "can I hold 45 W/kg?", "4,5 watts par kilo"]) expect(power(text), text).toEqual({});
  });

  it("reads a change of power in both directions", () => {
    expect(power("je peux mettre cinquante watts de plus ?")).toEqual({ deltaPower: 50 });
    expect(power("20 watts more?")).toEqual({ deltaPower: 20 });
    expect(power("Shave off ten watts?")).toEqual({ deltaPower: -10 });
    expect(power("Je baisse un peu, genre 20 watts ?")).toEqual({ deltaPower: -20 });
    // Not one power of 320 W said in two pieces.
    for (const text of ["I'm at 300. 20 watts more?", "Je suis à 300, 20 watts de plus ?"]) expect(power(text), text).toEqual({ deltaPower: 20 });
    for (const text of ["Je lève le pied de 20 watts ?", "Je lève un peu le pied de 20 watts ?", "Je ralentis de 20 watts ?", "Je relâche de 20 watts ?", "Should I ease up by 20 watts?", "Should I dial it back 20 watts?"]) {
      expect(power(text), text).toEqual({ deltaPower: -20 });
    }
  });

  it("reads a change said with what changes, not as a power of 30 W", () => {
    for (const question of ["can i increase my power by 30 watts", "raise the pace by 30 watts", "je peux augmenter ma puissance de 30 watts", "monter l'allure de 30 watts"]) {
      expect(power(question), question).toEqual({ deltaPower: 30 });
    }
    for (const question of ["should i lower my power by 30 watts", "reduce the effort by 30 watts", "je dois baisser ma puissance de 30 watts", "réduire l'effort de 30 watts"]) {
      expect(power(question), question).toEqual({ deltaPower: -30 });
    }
    expect(power("can i increase my power to 300 watts")).toEqual({ targetPower: 300 });
    expect(power("je dois baisser ma puissance à 200 watts")).toEqual({ targetPower: 200 });
  });

  it("reads a power to come down to as that power, not as watts to take off", () => {
    for (const question of ["can i drop to 200 watts", "should i ease off to 200 watts", "can i lower to 200 w", "cut to 200 watts", "should i back off to 200 watts"]) {
      expect(power(question), question).toEqual({ targetPower: 200 });
    }
  });

  it("leaves out the power that only sets the scene", () => {
    expect(power("I'm at 250 watts, can I attack?")).toEqual({});
    expect(power("je suis à 250 W, j'attaque ?")).toEqual({});
    expect(power("my FTP is 280, can I go?")).toEqual({});
    expect(power("I ride at 180 normally, would 230 break me?")).toEqual({ targetPower: 230 });
  });

  it("does not take another number for a power", () => {
    expect(power("my heart rate is 180, do I ease off?")).toEqual({});
    expect(power("je suis à 90 tours, je mets plus gros ?")).toEqual({});
    expect(power("I'm doing 45 km/h, can I hold?")).toEqual({});
    expect(power("can I go in 500 m?")).toEqual({});
    for (const text of ["My heart is at 175, is it too much?", "175 bpm, c'est trop ?", "C'est trop tôt, 500 m ?", "Je suis à 280, c'est trop ?", "Mon FTP c'est 280, c'est bien ?"]) expect(power(text), text).toEqual({});
  });
});

describe("readDurationS", () => {
  it("does not take a gap or a wait for an effort", () => {
    for (const text of ["There's a gap of 8 seconds, do I go?", "8 secondes d'écart, j'y vais ?", "they're 20 seconds ahead", "Attack now or wait 2 minutes?", "J'attaque ou j'attends 2 minutes ?"]) {
      expect(duration(text), text).toBeUndefined();
    }
    for (const text of ["Ils sont à 10 secondes, j'y vais ?", "Il a pris 5 secondes, j'y vais ?", "J'ai 20 secondes sur eux, j'accélère ?", "They've got 10 seconds, do I go?", "I'm 20 seconds clear, do I keep pushing?"]) {
      expect(duration(text), text).toBeUndefined();
    }
    expect(duration("They have 20 seconds on us, can I push for 2 minutes?")).toBe(120);
    expect(duration("Il reste 30 secondes, je sprinte ?")).toBe(30);
    expect(duration("30 seconds up this hill at 400 watts?")).toBe(30);
  });

  it("reads the length of an effort", () => {
    expect(duration("for two and a half minutes")).toBe(150);
    expect(duration("pendant une minute trente")).toBe(90);
    expect(duration("sur une demi-heure")).toBe(1800);
    expect(duration("for 2:30")).toBe(150);
    for (const text of ["1h30", "1 h 30", "1 heure 30", "1 heure et 30 minutes", "1 hour and 30 minutes", "1:30:00"]) expect(duration(text), text).toBe(5400);
    expect(duration("for one minute")).toBe(60);
    expect(duration("for a minute")).toBe(60);
    expect(duration("twelve more minutes like this")).toBe(720);
    expect(duration("for ninety seconds")).toBe(90);
  });

  it("leaves out a time that is not the length of the effort", () => {
    expect(duration("do I attack in 2 minutes?")).toBeUndefined();
    expect(duration("j'attaque dans deux minutes ?")).toBeUndefined();
    expect(duration("ça fait 40 minutes que je roule, je tiens ?")).toBeUndefined();
    expect(duration("been sat on 270 for fifteen minutes, can I carry on?")).toBeUndefined();
  });
});

describe("readRemainingKm", () => {
  it("reads the distance to the finish however it is said", () => {
    expect(remaining("il reste cinq bornes, j'attaque ?")).toBe(5);
    expect(remaining("two and a half k to go")).toBe(2.5);
    expect(remaining("500 m to go")).toBe(0.5);
    expect(remaining("il reste 800 mètres")).toBe(0.8);
    expect(remaining("il reste 1 200 m")).toBe(1.2);
    expect(remaining("1,200 meters to go")).toBe(1.2);
    expect(remaining("last mile, do I go?")).toBe(1.61);
    expect(remaining("flamme rouge, je sprinte ?")).toBe(1);
    expect(remaining("600 metres, start the sprint?")).toBe(0.6);
  });

  it("does not take the length of a climb for it", () => {
    expect(remaining("the climb is 3 km long, can I hold?")).toBeUndefined();
    expect(remaining("il reste 2 km de montée ?")).toBeUndefined();
    expect(remaining("last km of the climb, do I push?")).toBeUndefined();
  });
});

describe("readZone", () => {
  it("reads a zone by its number or its name", () => {
    expect(zone("am I in zone three?")).toBe(3);
    expect(zone("je suis en endurance ?")).toBe(2);
    expect(zone("on est sur du foncier là ?")).toBe(2);
    expect(zone("am I at VO2 max?")).toBe(5);
  });

  it("names no zone for the sweet spot, which sits across two", () => {
    expect(zone("je suis en sweet spot là ?")).toBeUndefined();
  });
});
