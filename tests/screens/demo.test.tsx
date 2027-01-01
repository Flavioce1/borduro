import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../app/renderer/src/App";
import { demoRace } from "../../src/demo/demoRace";
import { fakeDesktop } from "./app";

/** Plays the demo to its end from the screen shown, on a clock moved by hand. */
async function playDemo(setupDone: boolean) {
  vi.useFakeTimers();
  const desktop = fakeDesktop({ setupDone, aiMode: "grok", grokKey: "xai-secret" });
  render(<App />);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  fireEvent.click(screen.getByRole("button", { name: "Try a demo" }));
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  expect(screen.getByText("Demo · made-up race")).toBeVisible();
  for (let s = 0; s < demoRace().samples.length + 30; s += 10) await act(async () => vi.advanceTimersByTimeAsync(10_000));
  return desktop;
}

describe("demo", () => {
  it("opens its review by itself at the end, saves nothing and offers no image to share nor debrief", async () => {
    const { coach, races, autosaves } = await playDemo(true);
    expect(screen.getByRole("heading", { level: 1, name: "Demo review" })).toBeVisible();
    expect(screen.queryByTestId("share-image")).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask the coach for a debrief" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Useful" })).toBeNull();
    expect(races).toEqual([]);
    expect(autosaves).toEqual([]);
    expect(coach.saveRace).not.toHaveBeenCalled();
    expect(coach.clearRaceInProgress).not.toHaveBeenCalled();
  });

  it("goes back to the setup of a visitor who had not finished it", async () => {
    await playDemo(false);
    fireEvent.click(screen.getByRole("button", { name: "Leave the demo" }));
    expect(screen.getByRole("button", { name: "Try a demo" })).toBeVisible();
  });
});
