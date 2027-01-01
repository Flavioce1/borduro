import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CoachApi } from "../../app/shared/api";
import { t } from "../../app/shared/i18n";
import type { Settings } from "../../app/shared/settings";
import { connectPower, importOf, openApp } from "./app";
import { bluetooth } from "./bluetooth";

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const step = (name: string) => screen.findByRole("heading", { level: 2, name });
const jump = (name: string) => within(screen.getByRole("navigation", { name: "Setup steps" })).getByRole("button", { name: new RegExp(name) });
const firstLaunch = (saved: Partial<Settings> = {}, answers: Partial<CoachApi> = {}) => openApp({ setupDone: false, ...saved }, answers);
const failing: Partial<CoachApi> = { setSettings: async () => { throw new Error("disk full"); } };
const noRide: Partial<CoachApi> = { setupStatus: async () => ({ activitiesDir: "/none", exists: false, refused: false, rides: 0 }) };
const box = (name: string) => screen.getByRole("textbox", { name });
const summaryOf = (name: string) => screen.getByText(name, { selector: "li span" }).closest("li") as HTMLElement;

describe("first-time setup", () => {
  it("goes from the language to the start screen", async () => {
    const app = await firstLaunch();
    expect(screen.getByRole("heading", { level: 1, name: "First-time setup" })).toBeVisible();
    expect(app.coach.getProfile).not.toHaveBeenCalled();
    for (const [title, seen] of [
      ["Language", "Step 1 of 9"], ["Zwift rides", "12 FIT rides"], ["Your profile", "Weight (optional)"], ["Strava", "Optional"],
      ["Sensors", "Power meter"], ["Coach AI", "Who phrases the answers"], ["Voice", "Coach voice"], ["During the race", "The coach speaks first"],
    ] as const) {
      expect(await step(title)).toHaveFocus();
      expect(await screen.findByText(seen)).toBeVisible();
      if (title === "Your profile") await app.rider.type(screen.getByRole("textbox", { name: "Weight (optional)" }), "68");
      await app.rider.click(button("Continue"));
    }
    await step("Summary");
    expect(summaryOf("Your profile")).toHaveTextContent("68.0 kg");
    expect(app.settings.setupDone).toBe(false);
    await app.rider.click(button("Build my profile"));
    expect(await screen.findByRole("button", { name: "Start the race" })).toBeVisible();
    expect(app.settings).toMatchObject({ setupDone: true, weightKg: 68 });
    expect(app.coach.getProfile).toHaveBeenCalled();
  });

  it("speaks the language chosen at once", async () => {
    const { rider } = await firstLaunch();
    await rider.click(screen.getByRole("radio", { name: "Français" }));
    expect(await screen.findByRole("button", { name: "Continuer" })).toBeVisible();
  });

  it("says what the voice questions need in the language chosen", async () => {
    // The main process writes this sentence, in the language of the moment.
    const { rider } = await firstLaunch({}, {
      whisperStatus: async () => ({ ready: true, state: "ready", message: t("Voice questions ready. Speech stays on this computer.") }),
    });
    await rider.click(screen.getByRole("radio", { name: "Français" }));
    await rider.click(await screen.findByRole("button", { name: /Voix/ }));
    expect(await screen.findByText(/Ta voix reste sur cet ordinateur/)).toBeVisible();
  });

  it("stays on the step while a value is wrong", async () => {
    const app = await firstLaunch();
    await app.rider.click(jump("Your profile"));
    await step("Your profile");
    await app.rider.type(screen.getByRole("textbox", { name: "Weight (optional)" }), "20");
    await app.rider.click(button("Continue"));
    expect(await screen.findByText("Enter a weight between 30 and 200 kg.")).toBeVisible();
    expect(screen.getByRole("heading", { level: 2, name: "Your profile" })).toBeVisible();
    expect(app.settings.weightKg).toBeUndefined();
  });

  it("keeps the search for a sensor at hand when the rider goes on with the setup", async () => {
    const { rider, send } = await firstLaunch();
    bluetooth.asleep = true;
    await rider.click(jump("Sensors"));
    await step("Sensors");
    await rider.click(button("Connect: Heart rate monitor"));
    await send("onBleDevices", []);
    const list = () => screen.getByRole("region", { name: "No sensor found yet" });
    expect(list()).toHaveTextContent("Moisten the strap");
    expect(list()).not.toHaveTextContent("Pedal");

    // Both sensors wait for this search: without its list, neither could be connected any more.
    await rider.click(button("Continue"));
    await step("Coach AI");
    await rider.click(button("Back"));
    await step("Sensors");
    expect(button("Connect: Power meter")).toBeDisabled();
    await rider.click(within(list()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(button("Connect: Power meter")).toBeEnabled());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the values typed when going back", async () => {
    const app = await firstLaunch();
    await app.rider.click(jump("Your profile"));
    await step("Your profile");
    await app.rider.type(screen.getByRole("textbox", { name: "Weight (optional)" }), "68");
    await app.rider.click(button("Back"));
    await step("Zwift rides");
    expect(app.settings.weightKg).toBe(68);
  });

  it("goes back even with a wrong value, which is not saved", async () => {
    const app = await firstLaunch();
    await app.rider.click(jump("Your profile"));
    await step("Your profile");
    await app.rider.type(screen.getByRole("textbox", { name: "Weight (optional)" }), "20");
    await app.rider.click(button("Back"));
    await step("Zwift rides");
    expect(app.settings.weightKg).toBeUndefined();
  });

  it("cannot finish without any ride or power, and says what to add", async () => {
    const { rider } = await firstLaunch({}, noRide);
    await rider.click(jump("Summary"));
    await step("Summary");
    expect(screen.getByText(/^To build your profile, add Zwift rides, .* or type your best 5 and 20-minute powers/)).toBeVisible();
    expect(button("Build my profile")).toBeDisabled();
  });

  it("starts without any ride, from the two best powers typed by the rider", async () => {
    const app = await firstLaunch({}, noRide);
    await app.rider.click(jump("Zwift rides"));
    expect(await screen.findByText("No Zwift folder found")).toBeVisible();
    expect(screen.getByText(/^No Zwift, or no rides yet\? You can still start: .* in the next step\.$/)).toBeVisible();
    await app.rider.click(button("Continue"));
    await step("Your profile");
    await app.rider.type(box("Best 5 minutes"), "300");
    await app.rider.type(box("Best 20 minutes"), "250");
    expect(screen.getByText("With your safety margin: critical power 222 W, W′ reserve 19.0 kJ.")).toBeVisible();
    await app.rider.click(jump("Summary"));
    await step("Summary");
    expect(summaryOf("Your profile")).toHaveTextContent("you typed 300 W over 5 min, 250 W over 20 min");
    await app.rider.click(button("Build my profile"));
    expect(await screen.findByRole("button", { name: "Start the race" })).toBeVisible();
    expect(app.settings).toMatchObject({ setupDone: true, typedBests: { best5min: 300, best20min: 250 } });
    expect(Date.now() - (app.settings.typedBests?.typedAtMs ?? 0)).toBeLessThan(60_000);
  });

  it.each([
    ["300", "", "Enter both powers, or leave both empty."],
    ["300", "2500", "Enter powers between 50 and 700 W."],
    ["250", "300", /^Your best 5 minutes must be higher than your best 20/],
  ])("does not save best powers that say nothing: %s and %s", async (best5, best20, problem) => {
    const app = await firstLaunch({}, noRide);
    await app.rider.click(jump("Your profile"));
    await step("Your profile");
    await app.rider.type(box("Best 5 minutes"), best5);
    if (best20) await app.rider.type(box("Best 20 minutes"), best20);
    expect(screen.queryByText(problem)).toBeNull();
    await app.rider.click(button("Continue"));
    expect(await screen.findByText(problem)).toBeVisible();
    expect(screen.getByRole("heading", { level: 2, name: "Your profile" })).toBeVisible();
    expect(app.settings.typedBests).toBeUndefined();
  });

  it("doubts two powers that do not fit together, while they are typed", async () => {
    const { rider } = await firstLaunch({}, noRide);
    await rider.click(jump("Your profile"));
    await step("Your profile");
    await rider.type(box("Best 5 minutes"), "260");
    await rider.type(box("Best 20 minutes"), "255");
    expect(screen.getByText(/^Your best 5 minutes barely beat your best 20/)).toBeVisible();
  });

  it("builds a profile from imported files, without Zwift or Strava", async () => {
    let rides = 0;
    const { rider } = await firstLaunch({}, {
      setupStatus: async () => ({ activitiesDir: "/none", exists: false, refused: false, rides }),
      importFitFiles: async () => importOf((rides = 3)),
    });
    await rider.click(jump("Zwift rides"));
    expect(await screen.findByText("No Zwift folder found")).toBeVisible();
    expect(screen.getByText("/none")).toBeVisible();
    await rider.click(button("Import .fit (Garmin / Strava)"));
    expect(await screen.findByText("3 FIT rides")).toBeVisible();
    // They do not come from the folder of a game.
    expect(screen.queryByText("/none")).toBeNull();
    await rider.click(jump("Summary"));
    await step("Summary");
    expect(button("Build my profile")).toBeEnabled();
  });

  it("promises no profile from rides that cannot give one, and takes the powers typed instead", async () => {
    const app = await firstLaunch();
    const getProfile = vi.mocked(app.coach.getProfile);
    const computed = await getProfile();
    getProfile.mockImplementation(async () => (app.settings.typedBests ? computed : { ok: false, error: "Rides too short." }));
    await app.rider.click(jump("Zwift rides"));
    expect(await screen.findByText("12 FIT rides")).toBeVisible();
    expect(await screen.findByText(/^Rides too short\. You can still start: /)).toBeVisible();
    await app.rider.click(jump("Summary"));
    expect(await screen.findByText(/^Rides too short\. To build your profile, /)).toBeVisible();
    expect(button("Build my profile")).toBeDisabled();

    await app.rider.click(jump("Your profile"));
    await step("Your profile");
    await app.rider.type(box("Best 5 minutes"), "300");
    await app.rider.type(box("Best 20 minutes"), "250");
    await app.rider.click(jump("Summary"));
    await step("Summary");
    expect(screen.queryByText(/Rides too short/)).toBeNull();
    await app.rider.click(button("Build my profile"));
    expect(await screen.findByRole("button", { name: "Start the race" })).toBeVisible();
  });

  it("says when the system keeps Borduro out of the rides folder, and when files could not be imported", async () => {
    const { rider } = await firstLaunch({}, {
      setupStatus: async () => ({ activitiesDir: "/rides", exists: true, refused: true, rides: 0 }),
      importFitFiles: async () => importOf(0),
    });
    await rider.click(jump("Zwift rides"));
    expect(await screen.findByText(/^Borduro is not allowed to read this folder/)).toBeVisible();
    await rider.click(button("Import .fit (Garmin / Strava)"));
    expect(await screen.findByText("Could not import these .fit files.")).toBeVisible();
    expect(screen.getByRole("alert")).toBeVisible();
  });

  it("does not take rides already imported for an error", async () => {
    const { rider } = await firstLaunch({}, { importFitFiles: async () => importOf(0, 2) });
    await rider.click(jump("Zwift rides"));
    await rider.click(button("Import .fit (Garmin / Strava)"));
    expect(await screen.findByText("2 rides already in Borduro.")).toBeVisible();
    expect(screen.queryByText(/Could not import/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("needs no AI: nothing to fill in, nothing to test, and the summary says so", async () => {
    const { rider, coach } = await firstLaunch();
    await rider.click(jump("Coach AI"));
    await step("Coach AI");
    expect(screen.getByRole("combobox", { name: "Who phrases the answers" })).toHaveDisplayValue("No AI: computed answers");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByLabelText("Access token")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Save and/ })).toBeNull();
    await rider.click(jump("Summary"));
    await step("Summary");
    expect(summaryOf("Coach AI")).toHaveTextContent("No AI: computed answers");
    expect(coach.checkCoach).not.toHaveBeenCalled();
  });

  it("says that Grok comments on a race after the ride, not during it", async () => {
    const { rider } = await firstLaunch();
    await rider.click(jump("Coach AI"));
    await step("Coach AI");
    expect(screen.queryByText(/^Grok comments on your race after the ride/)).toBeNull();
    await rider.selectOptions(screen.getByRole("combobox", { name: "Who phrases the answers" }), "grok");
    expect(screen.getByText(/^Grok comments on your race after the ride/)).toBeVisible();
  });

  it("forgets the test of an AI once another is chosen", async () => {
    const { rider } = await firstLaunch();
    const inSummary = async () => {
      await rider.click(jump("Summary"));
      await step("Summary");
      return summaryOf("Coach AI");
    };
    await rider.click(jump("Coach AI"));
    await step("Coach AI");
    const choice = () => screen.getByRole("combobox", { name: "Who phrases the answers" });
    await rider.selectOptions(choice(), "server");
    await rider.click(button("Save and test"));
    expect(await screen.findByText("Server reachable, token accepted.")).toBeVisible();
    expect(await inSummary()).toHaveTextContent("Server reachable");
    await rider.click(jump("Coach AI"));
    await step("Coach AI");
    await rider.selectOptions(choice(), "local");
    expect(await inSummary()).toHaveTextContent("Not tested");
  });

  it("shows in the summary the sensor just connected", async () => {
    const { rider } = await firstLaunch();
    await rider.click(jump("Sensors"));
    await step("Sensors");
    await connectPower(rider);
    await rider.click(jump("Summary"));
    await step("Summary");
    await waitFor(() => expect(summaryOf("Sensors")).toHaveTextContent("KICKR"));
  });

  it("tells a rider without Zwift what works for them, and what to leave aside", async () => {
    const { rider } = await firstLaunch();
    await rider.click(jump("Sensors"));
    await step("Sensors");
    expect(screen.getByText(/Borduro only reads them, with or without a game\.$/)).toBeVisible();
    await rider.click(jump("During the race"));
    await step("During the race");
    expect(screen.getByText("Opens the race window as soon as a ride is detected in your game.")).toBeVisible();
    expect(screen.getByText(/^Zwift only: .+ Without Zwift, leave this option as it is\.$/)).toBeVisible();
    expect(screen.getByRole("switch", { name: "Read nearby riders" })).toBeChecked();
  });

  // A rejection left unhandled fails the run: these also check that the failure stops at the message.
  it("says when a choice could not be saved", async () => {
    const { rider } = await firstLaunch({}, failing);
    await rider.click(screen.getByRole("radio", { name: "Français" }));
    expect(await screen.findByText("Could not save settings.")).toBeVisible();
    await rider.click(jump("During the race"));
    await step("During the race");
    await rider.click(screen.getByRole("switch", { name: "The coach speaks first" }));
    expect(await screen.findByText("Could not save settings.")).toBeVisible();
  });

  it("stays on the summary when the setup could not be finished", async () => {
    const { rider } = await firstLaunch({}, failing);
    await rider.click(jump("Summary"));
    await step("Summary");
    await rider.click(button("Build my profile"));
    expect(await screen.findByText("Could not finish setup.")).toBeVisible();
    expect(button("Build my profile")).toBeEnabled();
  });
});
