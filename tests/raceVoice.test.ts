import { expect, it, vi } from "vitest";
import { prepareVoice, setPreferredVoice } from "../app/renderer/src/race/speech";
import type { VoiceStatus } from "../app/shared/neuralVoice";

it("prepares the selected voice when its model finishes downloading during a race", async () => {
  const status: VoiceStatus = {
    engines: { supertonic: { engine: "idle" }, pocket: { engine: "idle" } },
    models: { supertonic: { model: "downloading" }, "pocket-fr": { model: "missing" }, "pocket-en": { model: "missing" } },
  };
  let update!: (status: VoiceStatus) => void;
  const prepared: string[] = [];
  vi.stubGlobal("window", { coach: {
    neuralVoiceStatus: async () => status,
    onNeuralVoiceStatus: (listener: typeof update) => { update = listener; },
    prepareNeuralVoice: (id: string) => prepared.push(id),
  } });
  try {
    setPreferredVoice("neural:M4");
    const stop = prepareVoice();
    await Promise.resolve();
    expect(prepared).toEqual([]);
    status.models.supertonic = { model: "ready" };
    update(status);
    update(status);
    expect(prepared).toEqual(["neural:M4"]);
    stop();
  } finally {
    vi.unstubAllGlobals();
  }
});
