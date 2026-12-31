import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CoachApi, ProfileMessage } from "../../app/shared/api";
import { importOf, openApp, PROFILE } from "./app";

const typedAtMs = Date.UTC(2026, 2, 14, 12);
const bestEfforts = () => screen.getByRole("region", { name: "Best efforts" });
/** What the profile says it rests on: the start screen, still there behind, says the same. */
const origin = () => {
  const [start, profile] = screen.getAllByText(/% margin/).map((line) => line.textContent);
  expect(start).toBe(profile);
  return profile;
};

async function onProfile(changes: Partial<typeof PROFILE>, answers: Partial<CoachApi> = {}) {
  const app = await openApp({}, { getProfile: async (): Promise<ProfileMessage> => ({ ...PROFILE, ...changes }), ...answers });
  await app.rider.click(screen.getByRole("button", { name: "View profile" }));
  await screen.findByRole("heading", { level: 1, name: "Power profile" });
  return app;
}

describe("power profile", () => {
  it("draws and lists the best efforts of the rides", async () => {
    await onProfile({});
    expect(origin()).toBe("12 rides (last 90 days) · 5% margin");
    expect(within(bestEfforts()).getByRole("img", { name: /^Power curve/ })).toBeVisible();
    expect(within(bestEfforts()).getAllByRole("row")).toHaveLength(5);
    expect(screen.queryByText(/typed/)).toBeNull();
  });

  it("says that the powers were typed, and shows none of them as ridden", async () => {
    await onProfile({ curve: [], rides: 0, typed: { best5min: 300, best20min: 250, typedAtMs } });
    expect(origin()).toBe("5 and 20-minute powers typed by you on March 14, 2026 (last 90 days) · 5% margin");
    expect(within(bestEfforts()).getByText("Only what you rode shows here, not the powers you typed.")).toBeVisible();
    expect(within(bestEfforts()).queryByRole("img")).toBeNull();
    expect(within(bestEfforts()).queryByRole("table")).toBeNull();
  });

  it("names the one power that no ride reached", async () => {
    await onProfile({ rides: 3, typed: { best20min: 290, typedAtMs } });
    expect(origin()).toBe("3 rides · 20-minute power typed by you on March 14, 2026 (last 90 days) · 5% margin");
    expect(within(bestEfforts()).getAllByRole("row")).toHaveLength(5);
  });

  it("counts the files imported, and says when none could be", async () => {
    let rides = 1;
    const { rider } = await onProfile({}, { importFitFiles: async () => importOf(rides) });
    const importButton = screen.getByRole("button", { name: "Import .fit (Garmin / Strava)" });
    await rider.click(importButton);
    expect(await screen.findByText("1 ride added.")).toBeVisible();
    rides = 0;
    await rider.click(importButton);
    expect(await screen.findByText("Could not import these .fit files.")).toBeVisible();
  });

  it("does not take rides already imported for an error", async () => {
    let answer = importOf(0, 2);
    const { rider } = await onProfile({}, { importFitFiles: async () => answer });
    const importButton = screen.getByRole("button", { name: "Import .fit (Garmin / Strava)" });
    await rider.click(importButton);
    expect(await screen.findByText("2 rides already in Borduro.")).toBeVisible();
    expect(screen.queryByText(/Could not import/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    answer = importOf(3, 2);
    await rider.click(importButton);
    expect(await screen.findByText("3 rides added, 2 already in Borduro.")).toBeVisible();

    // A real refusal is still told, next to the ride that was there.
    answer = importOf(0, 1, 1);
    await rider.click(importButton);
    expect(await screen.findByText("1 ride already in Borduro. Could not import these .fit files.")).toBeVisible();
  });
});
