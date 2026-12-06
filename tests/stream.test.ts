import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { phrase } from "../app/main/coachClient";
import type { Llm } from "../src/coach/coach";
import { createCoachServer } from "../server/app";

describe("SSE streaming", () => {
  it("streams the reply to the client over SSE", async () => {
    const llm: Llm = {
      async complete() {
        return "Unused";
      },
      async completeStream(_input, onDelta) {
        onDelta("Yes, ");
        onDelta("go ");
        onDelta("hard.");
        return "Yes, go hard.";
      },
    };
    const server = createCoachServer({ llm, tokens: new Set(["stream-tok"]) });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      const partials: string[] = [];
      const res = await phrase(
        { kind: "status", facts: { balancePercent: 82, cp: 230, profileLikelyLow: false } },
        { serverUrl: url, token: "stream-tok" },
        (partial) => partials.push(partial),
      );
      expect(res.text).toBe("Yes, go hard.");
      expect(partials).toEqual(["Yes, ", "Yes, go ", "Yes, go hard."]);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
