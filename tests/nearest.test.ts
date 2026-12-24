import { describe, expect, it } from "vitest";
import { nearestTo, type Example } from "../src/coach/nearest";
import { parseQuestion } from "../src/coach/questions";

const examples: Example[] = [
  { text: "how is my tank looking right now?", intent: "status" },
  { text: "how is my tank doing?", intent: "status" },
  { text: "is my tank looking empty?", intent: "status" },
  { text: "should i bridge over to that group?", intent: "bridge" },
  { text: "do i bridge over to the next group?", intent: "bridge" },
  { text: "where can i buy a new saddle?", intent: "unknown" },
];

describe("nearestTo", () => {
  const nearest = nearestTo(examples);

  it("reads a question from the examples that look like it", () => {
    expect(nearest("so how is that tank looking?")).toBe("status");
    expect(nearest("do i brige over to that group?")).toBe("bridge");
    expect(nearest("where can i buy a new bike?")).toBe("unknown");
  });

  it("says nothing when no example is close", () => {
    expect(nearest("what is the capital of france?")).toBeUndefined();
    expect(nearest("")).toBeUndefined();
  });

  it("says nothing on one or two words", () => {
    expect(nearest("tank looking")).toBeUndefined();
  });

  it("can leave one example out", () => {
    const alone = nearestTo([{ text: "is my tank looking empty?", intent: "status" }]);
    expect(alone("is my tank looking empty?")).toBe("status");
    expect(alone("is my tank looking empty?", "is my tank looking empty?")).toBeUndefined();
  });

  it("takes any number for the same number", () => {
    const alone = nearestTo([{ text: "will 280 w do it?", intent: "attack" }]);
    expect(alone("will 320 w do it?")).toBe("attack");
  });
});

describe("a question no rule recognizes", () => {
  it("is not scored with its own label", () => {
    // In the examples, and like no other: only its own label would tell.
    expect(parseQuestion("La des cendres est loin ?").intent).toBe("ahead");
    expect(parseQuestion("La des cendres est loin ?", { unseen: true }).intent).toBe("unknown");
  });

  it("goes to the model when it is like none of the examples", () => {
    expect(parseQuestion("what is the capital of France?").intent).toBe("unknown");
    expect(parseQuestion("can you hear me?").intent).toBe("unknown");
  });
});
