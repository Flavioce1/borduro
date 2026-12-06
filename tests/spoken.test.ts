import { describe, expect, it } from "vitest";
import { attackText, bridgeText, pelotonText, rivalText, statusText } from "../src/coach/answer";
import { toSpokenText } from "../src/coach/spoken";

describe("toSpokenText", () => {
  it("spells units out so voices do not read W as a letter", () => {
    expect(toSpokenText("Partly: 300 W for 2 min 30 s at most.")).toBe("Partly: 300 watts for 2 minutes 30 seconds at most.");
    expect(toSpokenText("Partiel : 300 W pendant 1 min maximum.", "fr")).toBe("Partiel : 300 watts pendant 1 minute maximum.");
    expect(toSpokenText("4.2 W/kg, 38 km/h, 12 km to go, 160 bpm")).toBe(
      "4.2 watts per kilo, 38 kilometers per hour, 12 kilometers to go, 160 beats per minute",
    );
    expect(toSpokenText("4,2 W/kg à 38 km/h, 160 bpm", "fr")).toBe("4,2 watts par kilo à 38 kilomètres-heure, 160 pulsations");
  });

  it("says the W′ reserve and percentages in words", () => {
    expect(toSpokenText("W′ reserve 80%.")).toBe("reserve 80 percent.");
    expect(toSpokenText("Réserve W′ 80 %.", "fr")).toBe("Réserve 80 pour cent.");
    expect(toSpokenText("Your W' is at 40%")).toBe("Your reserve is at 40 percent");
  });

  it("turns symbols and brackets into short pauses", () => {
    expect(toSpokenText("Within your reach (+12 s · 260 W, 3.4 W/kg, cat. B).")).toBe(
      "Within your reach, plus 12 seconds, 260 watts, 3.4 watts per kilo, category B.",
    );
    expect(toSpokenText("6 riders around · pace 250 W · 2 in the red.")).toBe("6 riders around, pace 250 watts, 2 in the red.");
    expect(toSpokenText("≈ 5 km — hold on")).toBe("about 5 kilometers, hold on");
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
