import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { phrase } from "../app/main/coachClient";
import type { Llm } from "../src/coach/coach";
import { createCoachServer } from "../server/app";

describe("streaming SSE", () => {
  it("diffuse la reponse en streaming SSE au client", async () => {
    const llm: Llm = {
      async complete() {
        return "Non utilise";
      },
      async completeStream(_input, onDelta) {
        onDelta("Oui, ");
        onDelta("vas-y ");
        onDelta("fort.");
        return "Oui, vas-y fort.";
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
      expect(res.text).toBe("Oui, vas-y fort.");
      expect(partials).toEqual(["Oui, ", "Oui, vas-y ", "Oui, vas-y fort."]);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
