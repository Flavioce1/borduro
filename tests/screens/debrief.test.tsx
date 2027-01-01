import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CoachApi } from "../../app/shared/api";
import type { DebriefMessage } from "../../app/shared/debrief";
import type { Settings } from "../../app/shared/settings";
import { connectPower, later, openApp, pedal, race } from "./app";

/** The comment of the rider's own model, asked for on the review of the race just finished. */

const ASK = "Ask the coach for a debrief";
const ASK_AGAIN = "Ask for another debrief";
const THINKING = "The coach is thinking… This can take up to 45 s.";
const button = (name: string) => screen.getByRole("button", { name });
const section = () => screen.getByRole("region", { name: "Coach debrief" });

/** Rides to the review. */
async function reviewed(saved: Partial<Settings> = {}, answers: Partial<CoachApi> = {}) {
  const app = await openApp({ recentKm: [20], alertsEnabled: false, ...saved }, answers);
  const ride = saved.startMode === "ride";
  await connectPower(app.rider);
  await app.rider.click(button(ride ? "Start the ride" : "Start the race"));
  await pedal(200);
  await app.rider.click(await screen.findByRole("button", { name: "Finish" }));
  later(600);
  await app.rider.click(button("Confirm"));
  await screen.findByRole("heading", { level: 1, name: ride ? "Ride review" : "Race review" });
  return app;
}

const pass = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

/** A debrief asked for on a clock moved by hand, which ends when `end` is called. */
async function asked() {
  let end: (message: DebriefMessage) => void = () => undefined;
  const debrief = vi.fn<CoachApi["debrief"]>(() => new Promise((resolve) => { end = resolve; }));
  await reviewed({ aiMode: "grok" }, { debrief });
  vi.useFakeTimers();
  fireEvent.click(button(ASK));
  await pass(0);
  return { debrief, end: (message: DebriefMessage) => act(async () => end(message)) };
}

describe("debrief of a finished race", () => {
  it.each(["anthropic", "grok", "openai", "local"] as const)("is offered with a model of the rider's own: %s", async (aiMode) => {
    const { coach } = await reviewed({ aiMode });
    expect(within(section()).getByRole("heading", { level: 2, name: "Coach debrief" })).toBeVisible();
    expect(within(section()).getByRole("button", { name: ASK })).toBeEnabled();
    expect(coach.debrief).not.toHaveBeenCalled();
  });

  it.each(["none", "server"] as const)("is not offered without one: %s", async (aiMode) => {
    await reviewed({ aiMode });
    expect(screen.queryByRole("region", { name: "Coach debrief" })).toBeNull();
    expect(screen.queryByRole("button", { name: ASK })).toBeNull();
  });

  it("is not offered in the history", async () => {
    const { rider, races } = await openApp({ aiMode: "grok" });
    races.push(race());
    await rider.click(button("History"));
    await rider.click(within(await screen.findByRole("table", { name: "Saved races" })).getByRole("button"));
    expect(screen.getByRole("region", { name: "Race measures" })).toBeVisible();
    expect(screen.queryByRole("button", { name: ASK })).toBeNull();
  });

  it("sends the summary of the ride and shows the answer", async () => {
    const debrief = vi.fn<CoachApi["debrief"]>(async () => ({ ok: true, text: "A steady ride, well managed." }));
    const { rider } = await reviewed({ aiMode: "local", startMode: "ride" }, { debrief });
    await rider.click(button(ASK));
    const answer = await within(section()).findByText("A steady ride, well managed.");
    expect(answer.closest("[aria-live]")).toHaveAttribute("aria-live", "polite");
    expect(debrief).toHaveBeenCalledOnce();
    expect(debrief.mock.calls[0]![0]).toMatchObject({ mode: "ride", interrupted: false, advice: [] });
    expect(debrief.mock.calls[0]![0]).not.toHaveProperty("trace");
  });

  it("says after 6 s that the coach is thinking, and asks only once meanwhile", async () => {
    const { debrief, end } = await asked();
    await pass(5900);
    expect(within(section()).getByText("Coach is answering…")).toBeVisible();
    await pass(100);
    expect(within(section()).getByText(THINKING).closest("[aria-live]")).toHaveAttribute("aria-live", "polite");
    expect(button(ASK)).toBeDisabled();
    fireEvent.click(button(ASK));
    expect(debrief).toHaveBeenCalledOnce();

    await end({ ok: true, text: "A steady race." });
    expect(within(section()).getByText("A steady race.")).toBeVisible();
    expect(screen.queryByText(THINKING)).toBeNull();
    expect(button(ASK_AGAIN)).toBeEnabled();
  });

  it("offers another debrief once one was shown, even while it waits or after a failure", async () => {
    const { debrief, end } = await asked();
    await end({ ok: true, text: "A steady race." });
    expect(screen.queryByRole("button", { name: ASK })).toBeNull();
    fireEvent.click(button(ASK_AGAIN));
    expect(debrief).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("A steady race.")).toBeNull();
    expect(button(ASK_AGAIN)).toBeDisabled();
    await end({ ok: false, message: "Try again later." });
    expect(button(ASK_AGAIN)).toBeEnabled();
  });

  it("keeps an answer that came sooner", async () => {
    const { end } = await asked();
    await end({ ok: true, text: "A steady race." });
    await pass(10_000);
    expect(within(section()).getByText("A steady race.")).toBeVisible();
    expect(screen.queryByText(THINKING)).toBeNull();
  });

  it("shows what went wrong, and can be asked again", async () => {
    const message = "Could not reach the provider. Check your connection, then try again.";
    const { debrief, end } = await asked();
    await end({ ok: false, message });
    expect(within(section()).getByText(message)).toBeVisible();
    fireEvent.click(button(ASK));
    expect(screen.queryByText(message)).toBeNull();
    expect(debrief).toHaveBeenCalledTimes(2);
    await end({ ok: true, text: "A steady race." });
    expect(within(section()).getByText("A steady race.")).toBeVisible();
  });

  it("says what to do when the app itself does not answer", async () => {
    const { rider } = await reviewed({ aiMode: "grok" }, { debrief: async () => Promise.reject(new Error("No handler")) });
    await rider.click(button(ASK));
    expect(await within(section()).findByText("Could not get the debrief. Try again, or restart Borduro.")).toBeVisible();
    expect(button(ASK)).toBeEnabled();
  });

  it("leaves no timer behind when the screen closes", async () => {
    await asked();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });
});
