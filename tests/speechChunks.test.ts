import { describe, expect, it } from "vitest";
import { completeSentences, speechChunks, splitSentences } from "../src/coach/speechChunks";

describe("sentences", () => {
  it("splits on sentence ends but never on a decimal point", () => {
    expect(splitSentences("Go at 3.5 km. Yes! Really? Then sit in")).toEqual(["Go at 3.5 km.", "Yes!", "Really?", "Then sit in"]);
  });

  it("keeps a French closing quote with its sentence", () => {
    expect(splitSentences("Il a dit « Vas-y. » Puis rien.")).toEqual(["Il a dit « Vas-y. »", "Puis rien."]);
  });
});

describe("speech chunks", () => {
  it("cuts a long first sentence at its first clause so the voice starts sooner", () => {
    expect(speechChunks("You've still got 80 percent in the tank, so go now and keep it to two minutes. Then sit in.")).toEqual([
      "You've still got 80 percent in the tank,",
      "so go now and keep it to two minutes.",
      "Then sit in.",
    ]);
  });

  it("keeps a short first sentence whole", () => {
    expect(speechChunks("Yes, go. Hold it.")).toEqual(["Yes, go.", "Hold it."]);
  });

  it("lets a one-word opening go first, but never leaves fewer than three words after the cut", () => {
    expect(speechChunks("Partly: three hundred watts for two minutes thirty seconds at most.")).toEqual([
      "Partly:",
      "three hundred watts for two minutes thirty seconds at most.",
    ]);
    expect(speechChunks("You are well over your threshold on this climb, ease off.")).toEqual([
      "You are well over your threshold on this climb, ease off.",
    ]);
  });

  it("counts a figure as the several words the voice will say", () => {
    // Seven written words, but "340" is read "three hundred forty": long enough to cut.
    expect(speechChunks("Hold 340 W now, then sit in.")).toEqual(["Hold 340 W now,", "then sit in."]);
    expect(speechChunks("Hold 3 W now, then sit in.")).toEqual(["Hold 3 W now, then sit in."]);
  });

  it("returns nothing for empty text", () => {
    expect(speechChunks("  ")).toEqual([]);
  });
});

describe("streamed answers", () => {
  it("only releases sentences once the next one has started", () => {
    expect(completeSentences("First one. Second at 3.")).toEqual({ complete: "First one.", pending: "Second at 3." });
    expect(completeSentences("First one. Second at 3.5 km. Th")).toEqual({ complete: "First one. Second at 3.5 km.", pending: "Th" });
    expect(completeSentences("Still writing")).toEqual({ complete: "", pending: "Still writing" });
  });
});
