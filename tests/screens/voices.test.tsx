import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import type { VoiceStatus } from "../../app/shared/neuralVoice";
import { openApp } from "./app";

const MISSING: VoiceStatus = {
  models: { supertonic: { model: "missing" }, "pocket-fr": { model: "missing" }, "pocket-en": { model: "missing" } },
  engines: { supertonic: { engine: "idle" }, pocket: { engine: "idle" } },
};

it("credits the authors of the natural voice where it is chosen, before its download", async () => {
  const { rider } = await openApp({ voiceEnabled: true }, { neuralVoiceStatus: async () => MISSING });
  await rider.click(within(screen.getByRole("navigation", { name: "Main navigation" })).getByRole("button", { name: "Settings" }));
  expect(await screen.findByText(/Supertonic 3 by Supertone, under a license that forbids some uses/)).toBeVisible();
  await rider.selectOptions(screen.getByRole("combobox", { name: "Voice" }), "neural:pocket-alba");
  expect(screen.getByText(/Pocket TTS by Kyutai, converted by Vincweb, from a recording of Alba MacKenna \(CC BY 4\.0\)/)).toBeVisible();
});
