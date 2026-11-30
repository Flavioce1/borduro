import { describe, expect, it } from "vitest";
import { decide } from "../src/coach/decide";
import { buildUserMessage } from "../src/coach/prompt";
import { askCoach, type Llm } from "../src/coach/coach";

const model = { cp: 200, wPrime: 20000 };
// 36 km/h = 10 m/s ; 8000 m restants = 800 s
const base = { powerNow: 210, speedKmh: 36, distanceRemainingM: 8000, balanceJ: 16000 };

describe("decide", () => {
  it("partial : 300 W avec 16000 J, soit 160 s (calcul a la main)", () => {
    const f = decide(model, base, 300);
    expect(f.verdict).toBe("partial");
    expect(f.attackSeconds).toBe(160);
    expect(f.remainingS).toBe(800);
    expect(f.maxPowerToFinish).toBe(220); // 200 + 16000/800
    expect(f.balancePercent).toBe(80);
  });

  it("go : 215 W tenable jusqu'a l'arrivee", () => {
    const f = decide(model, base, 215);
    expect(f.verdict).toBe("go");
    expect(f.attackSeconds).toBe(800);
  });

  it("go : sous la CP, on tient indefiniment", () => {
    expect(decide(model, base, 190).verdict).toBe("go");
  });

  it("no : reserve quasi vide, moins de 30 s utiles", () => {
    const f = decide(model, { ...base, balanceJ: 1000 }, 300);
    expect(f.verdict).toBe("no");
    expect(f.attackSeconds).toBe(0);
  });

  it("reserve negative : refuse et signale que le profil est probablement trop bas", () => {
    const f = decide(model, { ...base, balanceJ: -500 }, 300);
    expect(f.verdict).toBe("no");
    expect(f.profileLikelyLow).toBe(true);
  });

  it("refuse une vitesse nulle", () => {
    expect(() => decide(model, { ...base, speedKmh: 0 }, 300)).toThrow();
  });
});

describe("askCoach", () => {
  it("envoie au modele uniquement des faits calcules et renvoie sa reponse", async () => {
    let received = "";
    const fake: Llm = {
      async complete({ user }) {
        received = user;
        return "  Oui, vas-y, mais 2 min 40 maximum.  ";
      },
    };
    const answer = await askCoach(fake, model, base, 300);
    expect(answer.text).toBe("Oui, vas-y, mais 2 min 40 maximum.");
    expect(received).toContain("partial");
    expect(received).toContain("2 min 40 s");
    expect(received).toContain("220 W");
    expect(received).toBe(buildUserMessage(answer.facts));
  });
});
