import { describe, expect, it } from "vitest";
import { sayDuration, wordFacts } from "../src/coach/factWording";
import { inventedNumbers } from "../src/coach/guard";
import type { HoldFacts } from "../src/coach/hold";
import type { CoachRequest } from "../src/coach/request";

describe("sayDuration", () => {
  it.each([
    [1, "1 second"],
    [45, "45 seconds"],
    [60, "a minute"],
    [70, "just over a minute"],
    [90, "a minute and a half"],
    [95, "about a minute and a half"],
    [110, "about 2 minutes"],
    [120, "2 minutes"],
    [123, "about 2 minutes"],
    [150, "2 and a half minutes"],
    [266, "about 4 and a half minutes"],
    [299, "about 5 minutes"],
    [425, "about 7 minutes"],
    [3580, "about an hour"],
    [3600, "an hour"],
    [5400, "an hour and a half"],
    [6300, "an hour and three quarters"],
    [7500, "about 2 hours"],
    [9000, "2 and a half hours"],
  ])("says %i s as %j", (seconds, text) => {
    expect(sayDuration(seconds)).toBe(text);
  });
});

describe("rounded durations", () => {
  it("always pass the check of the answer", () => {
    for (let holdS = 1; holdS <= 4 * 3600; holdS += holdS < 600 ? 1 : 7) {
      const request: CoachRequest = { kind: "hold", facts: { verdict: "partial", powerW: 300, current: false, holdS, cp: 260, balancePercent: 80 } as HoldFacts };
      expect(inventedNumbers(`Hold it for ${sayDuration(holdS)}.`, request), `${holdS} s: ${sayDuration(holdS)}`).toEqual([]);
    }
  });
});

describe("wordFacts", () => {
  it("writes units in full and rounds durations, once with about", () => {
    expect(wordFacts("Estimated time remaining: about 4 min 26 s, 3.6 W/kg, 70%, 92 rpm")).toBe(
      "Estimated time remaining: about 4 and a half minutes, 3.6 watts per kilo, 70 percent, 92 revolutions per minute",
    );
    expect(wordFacts("At 300 W: 7 min 5 s")).toBe("At 300 watts: about 7 minutes");
    expect(wordFacts("above your 20 min best (280 W)")).toBe("above your 20-minute best (280 watts)");
  });

  it("calls a zone by its name, and gives French units for a French answer", () => {
    expect(wordFacts("225 W, zone 3 (tempo); zone 5 VO2 max")).toBe("225 watts, the tempo zone; the VO2 max zone");
    expect(wordFacts("reserve 70%, 158 bpm", "fr")).toBe("reserve 70 pour cent, 158 pulsations");
  });

  it("keeps every power, percentage and distance exact", () => {
    expect(wordFacts("262 W, 98%, 1.5 km at 4.2%")).toBe("262 watts, 98 percent, 1.5 kilometers at 4.2 percent");
  });
});
