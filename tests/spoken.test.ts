import { describe, expect, it } from "vitest";
import { attackText, bridgeText, pelotonText, rivalText, statusText } from "../src/coach/answer";
import { toSpokenText } from "../src/coach/spoken";

describe("toSpokenText", () => {
  it("spells units out so voices do not read W as a letter", () => {
    expect(toSpokenText("Partly: 300 W for 2 min 30 s at most.")).toBe("Partly: 300 watts for 2 minutes 30 at most.");
    expect(toSpokenText("Limite : 300 W pendant 1 min maximum.", "fr")).toBe("Limite : 300 watts pendant 1 minute maximum.");
    expect(toSpokenText("4.2 W/kg, 38 km/h, 12 km to go, 160 bpm")).toBe(
      "4.2 watts per kilo, 38 kilometers per hour, 12 kilometers to go, 160 beats per minute",
    );
    expect(toSpokenText("4,2 W/kg à 38 km/h, 160 bpm", "fr")).toBe("4,2 watts par kilo à 38 kilomètres-heure, 160 pulsations");
  });

  it("says a round duration the short way, and keeps the word when it helps", () => {
    expect(toSpokenText("Yes: 340 W for 2 min 30 s.")).toBe("Yes: 340 watts for 2 minutes 30.");
    expect(toSpokenText("environ 1 min 15 s.", "fr")).toBe("environ 1 minute 15.");
    // "four minutes twelve" needs its unit; so does a duration followed by another figure. "Dix" is misread at the end.
    expect(toSpokenText("1 min 5 s, puis 4 min 12 s, puis 4 min 10 s", "fr")).toBe("1 minute 5 secondes, puis 4 minutes 12 secondes, puis 4 minutes 10 secondes");
    expect(toSpokenText("4 min 20 s 300 W", "fr")).toBe("4 minutes 20 secondes 300 watts");
    expect(toSpokenText("310 W for 5 min 0 s.")).toBe("310 watts for 5 minutes.");
  });

  it("says the W′ reserve and percentages in words", () => {
    expect(toSpokenText("W′ reserve 80%.")).toBe("reserve 80 percent.");
    expect(toSpokenText("Réserve W′ 80 %.", "fr")).toBe("Réserve 80 pour cent.");
    expect(toSpokenText("Your W' is at 40%")).toBe("Your reserve is at 40 percent");
  });

  it("turns symbols and brackets into short pauses", () => {
    expect(toSpokenText("Within your reach (+12 s · 260 W, 3.4 W/kg, cat. B).")).toBe(
      "Within your reach, 12 seconds ahead, 260 watts, 3.4 watts per kilo, category B.",
    );
    expect(toSpokenText("6 riders around · pace 250 W · 2 in the red.")).toBe("6 riders around, pace 250 watts, 2 in the red.");
    expect(toSpokenText("≈ 5 km — hold on")).toBe("about 5 kilometers, hold on");
  });

  it("says where the other rider is rather than a sign", () => {
    expect(toSpokenText("À ta portée (-0,8 s · 260 W, cat. A+).", "fr")).toBe("À ta portée, 0,8 seconde derrière, 260 watts, catégorie A plus.");
    expect(toSpokenText("Gap: +4 s")).toBe("Gap: 4 seconds ahead");
    // Another signed figure keeps its sign, and a range is not a gap.
    expect(toSpokenText("+5 W, 10-20 s")).toBe("plus 5 watts, 10 to 20 seconds");
  });

  it("reads the units a model writes its own way", () => {
    expect(toSpokenText("Vise 90 tr/min après 1h05.", "fr")).toBe("Vise 90 tours par minute après 1 heure 5 minutes.");
    expect(toSpokenText("Above your 20-min best, 2h00 in.")).toBe("Above your 20-minute best, 2 hours in.");
    expect(toSpokenText("Encore 1 h 12 min, ou 1 h 30.", "fr")).toBe("Encore 1 heure 12 minutes, ou 1 heure 30.");
    expect(toSpokenText("1 h 12 min to go.")).toBe("1 hour 12 minutes to go.");
    expect(toSpokenText("Il reste 450 m D+, puis 300 D+.", "fr")).toBe("Il reste 450 mètres de dénivelé, puis 300 de dénivelé.");
  });

  it("puts a unit in the plural from two on in French, and drops an empty decimal", () => {
    expect(toSpokenText("0 s, 0,8 s, 1 min, 1,9 km, 2 W, 21 s, 100 bpm", "fr")).toBe("0 seconde, 0,8 seconde, 1 minute, 1,9 kilomètre, 2 watts, 21 secondes, 100 pulsations");
    expect(toSpokenText("1,0 W/kg, puis 4,0 W/kg et 4,05 W/kg", "fr")).toBe("1 watt par kilo, puis 4 watts par kilo et 4,05 watts par kilo");
    expect(toSpokenText("0.8 s, 1.0 W/kg")).toBe("0.8 seconds, 1.0 watts per kilo");
  });

  it("reads the no-break spaces of the screen as spaces, and a quoted question without its quotes", () => {
    expect(toSpokenText("Oui\u00a0: 1\u202f200\u00a0W, 80\u202f%\u202f!", "fr")).toBe(toSpokenText("Oui : 1 200 W, 80 % !", "fr"));
    expect(toSpokenText("Demande-moi : « où j’en suis ? », « je peux attaquer ? ».", "fr")).toBe("Demande-moi : où j’en suis ? je peux attaquer ?");
  });

  it("says hours and minutes, with the unit once", () => {
    const partly = (attackSeconds: number, language: "en" | "fr") =>
      toSpokenText(attackText({ verdict: "partial", targetPower: 230, attackSeconds, remainingS: 21_600, balancePercent: 80, maxPowerToFinish: 210, profileLikelyLow: false }, language), language);
    expect(partly(14_850, "en")).toBe("Partly: 230 watts for 4 hours 7 minutes at most.");
    expect(partly(8422, "en")).toBe("Partly: 230 watts for 2 hours 20 minutes at most.");
    expect(partly(3600, "en")).toBe("Partly: 230 watts for 1 hour at most.");
    expect(partly(14_850, "fr")).toBe("Limite : 230 watts pendant 4 heures 7 minutes maximum.");
    expect(partly(8422, "fr")).toBe("Limite : 230 watts pendant 2 heures 20 maximum.");
    expect(toSpokenText("Hold 230 W for 1 h 30 minutes.")).toBe("Hold 230 watts for 1 hour 30 minutes.");
  });

  it("elides before a French one", () => {
    expect(toSpokenText("Plus que 1 km, à moins de 1 min.", "fr")).toBe("Plus qu'1 kilomètre, à moins d'1 minute.");
    expect(toSpokenText("Plus que 1 200 m.", "fr")).toBe("Plus que 1 200 mètres.");
  });

  it("leaves plain words alone and drops markdown and emoji", () => {
    expect(toSpokenText("**Go** now 🚴, sit in after.")).toBe("Go now, sit in after.");
    expect(toSpokenText("Stay calm, it's a long way.")).toBe("Stay calm, it's a long way.");
    expect(toSpokenText("Les 2 mètres du sommet", "fr")).toBe("Les 2 mètres du sommet");
  });

  it("reads every local answer without a bare unit symbol", () => {
    const leftovers = /\d\s?(W|km|bpm|min|s|%)(?!\p{L})/u;
    for (const language of ["en", "fr"] as const) {
      const texts = [
        attackText({ verdict: "partial", targetPower: 320, attackSeconds: 95, remainingS: 1800, balancePercent: 62, maxPowerToFinish: 240, profileLikelyLow: false }, language),
        attackText(
          { verdict: "no", targetPower: 400, targetDurationS: 120, attackSeconds: 0, remainingS: 900, balancePercent: 20, maxPowerToFinish: 230, profileLikelyLow: false },
          language,
        ),
        statusText({ balancePercent: 75, cp: 250, profileLikelyLow: false, maxPowerToFinish: 260 }, language),
        bridgeText(
          { verdict: "bridge", gapS: 8, groupSize: 5, bridgePowerW: 380, bridgeSeconds: 40, balancePercent: 70, afterBridgeBalancePercent: 45 } as Parameters<typeof bridgeText>[0],
          language,
        ),
        rivalText(
          { riderLabel: "A", level: "weaker", gapS: 4, myCpW: 250, livePowerW: 260, liveWkg: 3.4, liveHr: 171, category: "B" } as Parameters<typeof rivalText>[0],
          language,
        ),
        pelotonText(
          { nearbyCount: 6, aheadCount: 2, inGroupCount: 3, behindCount: 1, fatiguedCount: 2, balancePercent: 60, myCpW: 250, avgGroupPowerW: 240, strongestWkg: 4.1 } as Parameters<typeof pelotonText>[0],
          language,
        ),
      ];
      for (const text of texts) expect(toSpokenText(text, language), text).not.toMatch(leftovers);
    }
  });
});
