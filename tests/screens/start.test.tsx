import { act, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../app/renderer/src/App";
import { PacePlanPanel } from "../../app/renderer/src/components/PacePlan";
import type { PendingRace, ZwiftRouteInfo } from "../../app/shared/api";
import { t } from "../../app/shared/i18n";
import { connectPower, fakeDesktop, later, openApp, race } from "./app";
import { bluetooth } from "./bluetooth";

const start = () => screen.getByRole("button", { name: "Start the race" });
const distance = () => screen.getByRole("textbox", { name: "Target distance" });
const raceWindow = () => screen.findByRole("region", { name: "Coach advice" });

/** Zwift open on a route of 23.5 km. */
const route = (changes: Partial<ZwiftRouteInfo> = {}): ZwiftRouteInfo => ({
  totalDistanceM: 23_500, routeDistanceM: 23_000, leadinM: 500, ascentM: 180, name: "Test Loop", riding: true, atStart: true, logMtimeMs: Date.now(), ...changes,
});
/** A ride recorded by Zwift, 2 km done. */
const riding = () => ({
  progress: { distanceM: 2000, speedKmh: 36, trendSpeedKmh: 36, lastSampleMs: Date.now(), rideStartMs: Date.now() - 200_000 },
  fileMtimeMs: Date.now(),
  writeIntervalS: undefined,
});

describe("the first words", () => {
  it("are in the rider's language, before the settings are read", async () => {
    let read = true;
    const { coach } = fakeDesktop({ language: "fr" }, { getSettings: () => (read ? new Promise(() => undefined) : Promise.reject(new Error("No settings"))) });
    const { unmount } = render(<App />);
    expect(screen.getByRole("status")).toHaveTextContent(t("Loading Borduro…", undefined, "fr"));
    unmount();
    read = false;
    render(<App />);
    expect(coach.language).toBe("fr");
    expect(await screen.findByRole("alert")).toHaveTextContent(t("Could not load settings.", undefined, "fr"));
  });
});

describe("start screen", () => {
  it("says what is missing before the race can start, one thing at a time", async () => {
    const { rider, settings, coach } = await openApp();
    expect(settings.recentKm).toEqual([]);
    expect(start()).toBeDisabled();
    expect(screen.getByText("Connect a power sensor or start a ride in your game.")).toBeVisible();

    await connectPower(rider);
    expect(start()).toBeDisabled();
    expect(screen.getByText("Enter the target distance.")).toBeVisible();

    await rider.type(distance(), "23,5");
    expect(screen.queryByText("Enter the target distance.")).toBeNull();
    await rider.click(start());
    expect(within(await raceWindow()).getByRole("heading")).toHaveTextContent("Coach ready");
    expect(coach.setWindowMode).toHaveBeenLastCalledWith("race");
    expect(coach.setSettings).toHaveBeenCalledWith({ recentKm: [23.5] });
  });

  it("starts a ride without asking for a distance", async () => {
    const { rider } = await openApp();
    await connectPower(rider);
    await rider.click(screen.getByRole("radio", { name: "Ride" }));
    expect(screen.queryByRole("textbox", { name: "Target distance" })).toBeNull();
    await rider.click(screen.getByRole("button", { name: "Start the ride" }));
    await raceWindow();
    expect(screen.getByRole("button", { name: /^Keep going\?/ })).toBeVisible();
    expect(screen.queryByText("Remaining")).toBeNull();
  });

  it("says that the distance will not count down with a sensor and no game, without holding the race back", async () => {
    const { rider, send } = await openApp({ recentKm: [20] });
    const warned = () => screen.queryByText("No game detected on this computer: the distance will not count down. Open your game, or choose “Ride”.") !== null;
    expect(warned()).toBe(false);
    await connectPower(rider);
    expect(warned()).toBe(true);
    expect(start()).toBeEnabled();
    await rider.click(screen.getByRole("radio", { name: "Ride" }));
    expect(warned()).toBe(false);
    await rider.click(screen.getByRole("radio", { name: "Race" }));

    for (const game of ["zwift", "rouvy"] as const) {
      await send("onScreenStatus", { state: "idle", game });
      expect(warned()).toBe(false);
      await send("onScreenStatus", { state: "idle" });
      expect(warned()).toBe(true);
    }
    // Zwift tells it by its log too, even when its program is not seen.
    await send("onZwiftRoute", route());
    expect(warned()).toBe(false);
  });

  it("offers the last distances", async () => {
    const { rider } = await openApp({ recentKm: [42, 23.5] });
    expect(distance()).toHaveValue("42.0");
    await rider.click(screen.getByRole("button", { name: "23.5 km" }));
    expect(distance()).toHaveValue("23.5");
    expect(screen.getByRole("button", { name: "23.5 km" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "42.0 km" })).toHaveAttribute("aria-pressed", "false");
  });

  it("tells why a sensor did not connect, and lets the rider try again", async () => {
    const { rider } = await openApp();
    bluetooth.failure = new DOMException("Bluetooth adapter not available.", "NotFoundError");
    await rider.click(screen.getByRole("button", { name: "Connect: Power meter" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Bluetooth is off or missing on this computer.");
    bluetooth.failure = undefined;
    await connectPower(rider);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says what to do when the profile cannot be computed, and opens the settings where all of it is", async () => {
    const { rider } = await openApp({ recentKm: [20] }, { getProfile: async () => ({ ok: false, error: "No ride found." }) });
    expect(screen.getByText("No ride found.")).toBeVisible();
    expect(screen.getByText(/^In Settings, choose your rides folder, .* or type your best 5 and 20-minute powers\.$/)).toBeVisible();
    expect(start()).toBeDisabled();
    await rider.click(screen.getByRole("button", { name: "Open Settings" }));
    expect(await screen.findByRole("textbox", { name: "Best 5 minutes" })).toBeVisible();
  });

  it("says what the profile lacks in the language just chosen", async () => {
    let error = "No ride found.";
    const { rider } = await openApp({ recentKm: [20] }, { getProfile: async () => ({ ok: false, error }) });
    expect(screen.getByText("No ride found.")).toBeVisible();
    await rider.click(screen.getByRole("button", { name: "Open Settings" }));
    error = "Aucune sortie.";
    await rider.click(await screen.findByRole("radio", { name: "Français" }));
    await rider.click(await screen.findByRole("button", { name: "Départ" }));
    expect(await screen.findByText("Aucune sortie.")).toBeVisible();
  });
});

describe("start screen with a game", () => {
  it("fills in the distance of the Zwift route, and leaves the one typed by the rider", async () => {
    const { rider, send } = await openApp();
    await send("onZwiftRoute", route());
    expect(screen.getByText(/^Test Loop · about 24 km · 180 m climbing$/)).toBeVisible();
    expect(distance()).toHaveValue("23.5");
    expect(start()).toBeEnabled();

    await rider.clear(distance());
    await rider.type(distance(), "47");
    await send("onZwiftRoute", route({ totalDistanceM: 30_000 }));
    expect(distance()).toHaveValue("47");
  });

  it("joins a ride under way", async () => {
    const { rider, send } = await openApp({ recentKm: [20] });
    expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
    await send("onGameProgress", riding());
    expect(screen.getByText("Zwift ride in progress · 2.0 km ridden")).toBeVisible();
    await rider.click(screen.getByRole("button", { name: "Join" }));
    await raceWindow();
  });

  it("opens the race window by itself only when asked to", async () => {
    const { rider, send } = await openApp({ recentKm: [20] });
    await send("onGameProgress", riding());
    expect(screen.queryByRole("region", { name: "Coach advice" })).toBeNull();

    await rider.click(screen.getByRole("button", { name: "Settings" }));
    await rider.click(screen.getByRole("switch", { name: "Auto-start when you ride" }));
    await rider.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Settings saved.");
    // Never over the settings form.
    expect(screen.queryByRole("region", { name: "Coach advice" })).toBeNull();
    await rider.click(screen.getByRole("button", { name: "Start" }));
    await raceWindow();
  });

  it.each([
    ["further than its route", 24_000, undefined],
    ["past the finish it logged itself, short of the length of its route", 23_200, { finishM: 23_000, nominalM: 23_500, basis: "complete" as const, completions: 1 }],
  ])("leaves alone a ride %s: Borduro was reopened after the race", async (_how, distanceM, finish) => {
    const { send } = await openApp({ autoStartRace: true });
    const { progress, ...message } = riding();
    if (finish) await send("onCourse", { rideStartMs: progress.rideStartMs, route: { name: "Test Loop", routeM: 23_000, leadinM: 500 }, finish });
    await send("onZwiftRoute", route());
    await send("onGameProgress", { ...message, progress: { ...progress, distanceM } });
    expect(screen.queryByRole("region", { name: "Coach advice" })).toBeNull();
    expect(screen.getByRole("button", { name: "Join" })).toBeVisible();

    // The next ride is another race.
    await send("onGameProgress", { ...message, progress: { ...progress, rideStartMs: Date.now() - 10_000, distanceM: 60 } });
    await raceWindow();
  });

  it("asks before reading the numbers of another game", async () => {
    const { rider, send, settings } = await openApp({ recentKm: [20] });
    expect(settings.readGameScreen).toBe(false);
    await send("onScreenStatus", { game: "rouvy", state: "idle" });
    expect(screen.getByText("Rouvy detected")).toBeVisible();
    expect(screen.getByText("Connect a power sensor, or choose “Show its numbers”.")).toBeVisible();
    await rider.click(screen.getByRole("button", { name: "Show its numbers" }));
    await send("onScreenStatus", { game: "rouvy", state: "reading" });
    await send("onScreenReading", { game: "rouvy", atMs: Date.now(), distanceM: 1200, distanceDecimals: 2, speedKmh: 31, powerW: 210 });
    expect(screen.getByTestId("screen-state")).toHaveTextContent("1.20 km · 31 km/h · 210 W");
    expect(start()).toBeEnabled();
  });

  it("says what still works when the number reader cannot be downloaded", async () => {
    const { send } = await openApp({ recentKm: [20], readGameScreen: true });
    await send("onScreenStatus", { game: "rouvy", state: "download-failed", downloadError: "Check your Internet connection." });
    expect(screen.getByTestId("screen-state")).toHaveTextContent(
      "The number reader could not be downloaded. Check your Internet connection. In the meantime, the coach works from your sensors, without the game's distance.",
    );
    expect(screen.getByRole("button", { name: "Download the number reader (13 MB)" })).toBeEnabled();
  });
});

describe("a race left by the last session", () => {
  const left = (): PendingRace => ({
    kind: "resumable", journal: race(), mode: "race", reason: "recent", savedAtMs: Date.now() - 60_000, remainingM: 14_200,
  });

  it("is never thrown away by a double click", async () => {
    const { rider, coach } = await openApp({}, { pendingRace: async () => left() });
    const card = screen.getByTestId("race-in-progress");
    expect(within(card).getByRole("heading")).toHaveTextContent("Resume the race in progress, 14.2 km to go");

    await rider.dblClick(within(card).getByRole("button", { name: "Discard" }));
    expect(coach.endPendingRace).not.toHaveBeenCalled();

    later(600);
    await rider.click(within(card).getByRole("button", { name: "Confirm discard" }));
    expect(coach.endPendingRace).toHaveBeenCalledWith("discard");
    await waitFor(() => expect(screen.queryByTestId("race-in-progress")).toBeNull());
  });

  it("says how long ago it was saved, in hours when the game went on recording", async () => {
    await openApp({}, { pendingRace: async () => ({ ...left(), reason: "game-file-growing", savedAtMs: Date.now() - 11_530_000 }) });
    expect(screen.getByTestId("race-in-progress")).toHaveTextContent("saved 3 h 12 min ago · the game is still recording this ride");
  });

  it.each([
    ["as interrupted, when it stopped on the way", { ...race(), interrupted: true }, /^The race of .* stopped when Borduro closed\. It is saved in the history as interrupted\.$/],
    ["as any other, when its finish was crossed", race(), /^The race of .* is saved in the history\.$/],
  ])("is said to be saved %s", async (_how, journal, text) => {
    const { races, rider } = await openApp({}, { pendingRace: async () => ({ kind: "interrupted", journal }) });
    races.push(journal);
    const message = screen.getByTestId("race-interrupted");
    expect(within(message).getByText(text)).toBeVisible();
    await rider.click(within(message).getByRole("button", { name: "Review it" }));
    await screen.findByRole("button", { name: "Back to history" });
    expect(screen.queryAllByTestId("interrupted-note")).toHaveLength(journal.interrupted ? 1 : 0);
  });

  it("holds back the automatic start", async () => {
    const { send } = await openApp({ autoStartRace: true, recentKm: [20] }, { pendingRace: async () => left() });
    await send("onGameProgress", riding());
    expect(screen.getByRole("button", { name: "Join" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Coach advice" })).toBeNull();
  });

  it("holds back the automatic start while it is still being read from the disk", async () => {
    let found: (race: PendingRace | undefined) => void = () => undefined;
    const { send } = await openApp({ autoStartRace: true, recentKm: [20] }, { pendingRace: () => new Promise((resolve) => (found = resolve)) });
    await send("onGameProgress", riding());
    expect(screen.queryByRole("region", { name: "Coach advice" })).toBeNull();
    await act(async () => found(left()));
    expect(screen.getByTestId("race-in-progress")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Coach advice" })).toBeNull();
  });

  it("starts by itself once there is none", async () => {
    let found: (race: PendingRace | undefined) => void = () => undefined;
    const { send } = await openApp({ autoStartRace: true, recentKm: [20] }, { pendingRace: () => new Promise((resolve) => (found = resolve)) });
    await send("onGameProgress", riding());
    await act(async () => found(undefined));
    await raceWindow();
  });

  it("stays on offer when it cannot be resumed", async () => {
    const { rider } = await openApp({}, { pendingRace: async () => left() });
    await rider.click(screen.getByRole("button", { name: "Resume" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not resume the race.");
    expect(screen.getByRole("button", { name: "Resume" })).toBeEnabled();
  });

  it("says that it could not be saved", async () => {
    const { rider } = await openApp({}, { pendingRace: async () => left(), endPendingRace: async () => Promise.reject(new Error("Disk full")) });
    await rider.click(screen.getByRole("button", { name: "Save as finished" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save the race report to the local history.");
    expect(screen.getByTestId("race-in-progress")).toBeVisible();
  });

  it("does not come back in place of the history after the next race", async () => {
    const saved = race();
    const { rider, races, send } = await openApp({ recentKm: [20], autoStartRace: true }, { pendingRace: async () => left(), endPendingRace: vi.fn(async () => saved) });
    races.push(saved);
    await rider.click(screen.getByRole("button", { name: "Save as finished" }));
    await screen.findByRole("button", { name: "Back to history" });

    // The next ride starts by itself, straight from that report.
    await send("onGameProgress", riding());
    await rider.click(await screen.findByRole("button", { name: "Finish" }));
    later(600);
    await rider.click(screen.getByRole("button", { name: "Confirm" }));
    await rider.click(await screen.findByRole("button", { name: "Open history" }));
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Race history");
  });
});

describe("pace plan", () => {
  it("gives the time of a long race in hours and minutes", () => {
    const stretch = { finale: false, gradePct: 0, powerW: 200, reserveEndPct: 100 };
    render(
      <PacePlanPanel
        plan={{
          startM: 0, endM: 60_000, seconds: 7500, averageW: 200, finishReservePct: 100,
          sections: [{ ...stretch, kind: "flat", startM: 0, endM: 40_000, seconds: 4140 }, { ...stretch, kind: "climb", startM: 40_000, endM: 60_000, seconds: 3360 }],
          points: [{ m: 0, altM: 10, reservePct: 100 }, { m: 60_000, altM: 300, reservePct: 100 }],
        }}
      />,
    );
    expect(screen.getByText("≈ 2 h 5 min")).toBeVisible();
  });
});
