import { describe, expect, it } from "vitest";
import { decide } from "../src/coach/decide";
import { buildUserMessage } from "../src/coach/prompt";
import { askCoach, type Llm } from "../src/coach/coach";

const model = { cp: 200, wPrime: 20000 };
// 36 km/h = 10 m/s; 8000 m remaining = 800 s
const base = { powerNow: 210, speedKmh: 36, distanceRemainingM: 8000, balanceJ: 16000 };

describe("decide", () => {
  it("partial: 300 W with 16000 J, i.e. 160 s (worked out by hand)", () => {
    const f = decide(model, base, 300);
    expect(f.verdict).toBe("partial");
    expect(f.attackSeconds).toBe(160);
    expect(f.remainingS).toBe(800);
    expect(f.maxPowerToFinish).toBe(220); // 200 + 16000/800
    expect(f.balancePercent).toBe(80);
  });

  it("go: 215 W is sustainable to the finish", () => {
    const f = decide(model, base, 215);
    expect(f.verdict).toBe("go");
    expect(f.attackSeconds).toBe(800);
  });

  it("go: below CP, the effort is sustainable indefinitely", () => {
    expect(decide(model, base, 190).verdict).toBe("go");
  });

  it("no: reserve almost empty, less than 30 useful seconds", () => {
    const f = decide(model, { ...base, balanceJ: 1000 }, 300);
    expect(f.verdict).toBe("no");
    expect(f.attackSeconds).toBe(0);
  });

  it("negative reserve: refuses and flags that the profile is probably too low", () => {
    const f = decide(model, { ...base, balanceJ: -500 }, 300);
    expect(f.verdict).toBe("no");
    expect(f.profileLikelyLow).toBe(true);
  });

  it("rejects a zero speed", () => {
    expect(() => decide(model, { ...base, speedKmh: 0 }, 300)).toThrow();
  });
});

describe("askCoach", () => {
  it("sends only computed facts to the model and returns its answer", async () => {
    let received = "";
    const fake: Llm = {
      async complete({ user }) {
        received = user;
        return "  Yes, go, but 2 min 40 at most.  ";
      },
    };
    const answer = await askCoach(fake, model, base, 300);
    expect(answer.text).toBe("Yes, go, but 2 min 40 at most.");
    expect(received).toContain("only for 2 min 40 s");
    expect(received).toContain("2 min 40 s");
    expect(received).toContain("220 W");
    expect(received).toBe(buildUserMessage(answer.facts));
  });
});
