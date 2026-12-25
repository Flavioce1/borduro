import { act, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CoachApi, WhisperStatusMessage } from "../../app/shared/api";
import { openApp } from "./app";

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const pass = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
const status = (state: WhisperStatusMessage["state"]): Partial<CoachApi> => ({ whisperStatus: async () => ({ ready: state === "ready", state, message: "Voice questions." }) });

/** A microphone that hears a sound of this level, from 0 (muted) to 1. Its `stop` tells that it was closed. */
function plugMicrophone(level: number) {
  const stop = vi.fn();
  let sound: ReturnType<typeof setInterval>;
  const node = { connect: () => undefined, disconnect: () => undefined };
  const processor = {
    onaudioprocess: null as ((event: unknown) => void) | null,
    connect: () => void (sound = setInterval(() => processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(1600).fill(level) } }), 100)),
    disconnect: () => clearInterval(sound),
  };
  microphone(async () => ({ getTracks: () => [{ stop }] }));
  vi.stubGlobal("AudioContext", class {
    sampleRate = 16_000;
    state = "running";
    createMediaStreamSource = () => node;
    createScriptProcessor = () => processor;
    close = async () => undefined;
  });
  return stop;
}
const microphone = (getUserMedia: () => Promise<unknown>) =>
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { mediaDevices: { getUserMedia } }));

/** The voice step of the setup, on a clock moved by hand. */
async function inVoiceStep(answers: Partial<CoachApi> = {}) {
  const app = await openApp({ setupDone: false }, answers);
  await app.rider.click(within(screen.getByRole("navigation", { name: "Setup steps" })).getByRole("button", { name: /^7|Voice/ }));
  await screen.findByRole("heading", { level: 2, name: "Voice" });
  vi.useFakeTimers();
  return app;
}
async function testMicrophone() {
  fireEvent.click(button("Test the microphone"));
  await pass(0);
}

describe("test of the microphone, before the race", () => {
  it("listens for a few seconds, closes the microphone and says what it heard", async () => {
    const closed = plugMicrophone(0.3);
    const transcribeAudio = vi.fn(async () => ({ ok: true, text: "Can I attack?", ms: 200 }));
    const { rider } = await openApp({}, { transcribeAudio });
    await rider.click(button("Settings"));
    await screen.findByRole("button", { name: "Test the microphone" });
    vi.useFakeTimers();
    await testMicrophone();
    expect(screen.getByText(/^Listening… Ask a question out loud/)).toBeVisible();
    expect(button("Test the microphone")).toBeDisabled();
    expect(closed).not.toHaveBeenCalled();
    await pass(5000);
    expect(closed).toHaveBeenCalledOnce();
    expect(transcribeAudio).toHaveBeenCalledOnce();
    expect(screen.getByText("The microphone works. Borduro heard: “Can I attack?”")).toBeVisible();
    expect(button("Test the microphone")).toBeEnabled();
  });

  it("works in the setup before the speech model is there", async () => {
    plugMicrophone(0.3);
    const transcribeAudio = vi.fn();
    await inVoiceStep({ ...status("needs-model"), transcribeAudio });
    await testMicrophone();
    await pass(5000);
    expect(screen.getByText("The microphone works.")).toBeVisible();
    expect(transcribeAudio).not.toHaveBeenCalled();
  });

  it("says when it hears nothing", async () => {
    const closed = plugMicrophone(0);
    await inVoiceStep();
    await testMicrophone();
    await pass(5000);
    expect(closed).toHaveBeenCalledOnce();
    expect(screen.getByText(/^Borduro hears nothing\. Check that the microphone is not muted/)).toBeVisible();
  });

  it.each([
    ["NotAllowedError", "Borduro may not use the microphone: allow it in the system's privacy settings."],
    ["NotFoundError", "No microphone found. Plug one in, then try again."],
  ])("explains a %s, and can be tried again", async (name, message) => {
    microphone(async () => Promise.reject(new DOMException("Permission denied", name)));
    await inVoiceStep();
    await testMicrophone();
    expect(screen.getByText(message)).toBeVisible();
    plugMicrophone(0.3);
    await testMicrophone();
    expect(screen.queryByText(message)).toBeNull();
    expect(screen.getByText(/^Listening…/)).toBeVisible();
  });

  it("never shows the browser's own words", async () => {
    microphone(async () => Promise.reject(new TypeError("Failed to execute 'getUserMedia' on 'MediaDevices'")));
    await inVoiceStep();
    await testMicrophone();
    expect(screen.getByText("Microphone unavailable.")).toBeVisible();
  });

  it("closes the microphone when the rider goes on to the next step", async () => {
    const closed = plugMicrophone(0.3);
    await inVoiceStep();
    await testMicrophone();
    fireEvent.click(button("Continue"));
    await pass(100);
    expect(screen.getByRole("heading", { level: 2, name: "During the race" })).toBeVisible();
    expect(closed).toHaveBeenCalledOnce();
  });

  it.each(["engine-missing", "engine-failed", "unsupported"] as const)("is not offered when voice questions cannot work: %s", async (state) => {
    await inVoiceStep(status(state));
    expect(screen.getByText("Voice questions.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Test the microphone" })).toBeNull();
  });
});
