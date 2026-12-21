import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import type { WorkerReply, WorkerRequest } from "../app/main/neuralVoiceProtocol";

vi.mock("node:module", () => ({
  createRequire: () => () => ({
    createOfflineTtsAsync: async () => ({}),
    getOfflineTtsSampleRate: () => 44100,
    offlineTtsGenerateAsyncWithConfig: async (_handle: unknown, { text }: { text: string }) => {
      // If the discarded answer gets to the native engine, the alert cannot get through.
      if (text === "Discard me.") return new Promise(() => {});
      return { samples: Float32Array.of(1), sampleRate: 44100 };
    },
  }),
}));

it("returns urgent audio without waiting for a cancelled Supertonic sentence", async () => {
  const replies: WorkerReply[] = [];
  const port = Object.assign(new EventEmitter(), { postMessage: (reply: WorkerReply) => replies.push(reply) });
  const send = (data: WorkerRequest) => port.emit("message", { data });
  const parent = process.parentPort;
  try {
    Object.assign(process, { parentPort: port });
    await import("../app/main/neuralVoiceWorker");
    send({ type: "init", addonPath: "/addon", modelDir: "/models", numThreads: 1 });
    await new Promise(resolve => setImmediate(resolve));
    const sentence = { type: "synthesize" as const, language: "en", sid: 1, numSteps: 1, speed: 1 };
    send({ ...sentence, id: 1, text: "First." });
    send({ ...sentence, id: 2, text: "Discard me." });
    send({ type: "cancel", id: 2 });
    send({ ...sentence, id: 3, text: "Attack!" });
    await new Promise(resolve => setImmediate(resolve));
    expect(replies).toMatchObject([{ type: "ready" }, { type: "audio", id: 1 }, { type: "audio", id: 3 }]);
  } finally {
    Object.assign(process, { parentPort: parent });
  }
});
