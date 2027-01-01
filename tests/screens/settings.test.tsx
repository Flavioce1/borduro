import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CoachApi } from "../../app/shared/api";
import { t } from "../../app/shared/i18n";
import { AI_MODES, SAVED_KEY_MASK, type Settings } from "../../app/shared/settings";
import { connectPower, importOf, openApp } from "./app";

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const page = (name: string) => within(screen.getByRole("navigation", { name: "Main navigation" })).getByRole("button", { name });
const field = (name: string) => screen.getByRole("textbox", { name });

async function inSettings(saved: Partial<Settings> = {}, answers: Partial<CoachApi> = {}) {
  const app = await openApp(saved, answers);
  await app.rider.click(page("Settings"));
  await screen.findByRole("heading", { level: 1, name: "Settings" });
  return app;
}

async function retype(rider: Awaited<ReturnType<typeof inSettings>>["rider"], name: string, text: string) {
  await rider.clear(field(name));
  await rider.type(field(name), text);
}

describe("settings", () => {
  it("saves the form, and says so until something changes again", async () => {
    const app = await inSettings({ weightKg: 70 });
    await retype(app.rider, "Weight (optional)", "68,5");
    expect(screen.getByText("Changes not saved yet.")).toBeVisible();
    await app.rider.click(button("Save"));
    expect(await screen.findByText("Settings saved.")).toBeVisible();
    expect(app.settings.weightKg).toBe(68.5);

    await retype(app.rider, "Default attack", "80");
    expect(screen.queryByText("Settings saved.")).toBeNull();
    expect(app.settings.attackDeltaW).not.toBe(80);
  });

  it.each([
    ["Weight (optional)", "20", "Enter a weight between 30 and 200 kg."],
    ["Safety margin", "25", "Enter a margin between 0 and 20%."],
    ["Default attack", "5", "Enter an attack between 10 and 500 W."],
  ])("refuses a wrong value: %s", async (name, typed, problem) => {
    const { rider } = await inSettings();
    await retype(rider, name, typed);
    expect(screen.getByText(problem)).toBeVisible();
    expect(field(name)).toBeInvalid();
    expect(button("Save")).toBeDisabled();
  });

  it("keeps what was typed when the save fails", async () => {
    const { rider } = await inSettings({}, { setSettings: async () => { throw new Error("disk full"); } });
    await retype(rider, "Weight (optional)", "68");
    await rider.click(button("Save"));
    expect(await screen.findByText("Could not save settings.")).toBeVisible();
    expect(field("Weight (optional)")).toHaveValue("68");
    expect(button("Save")).toBeEnabled();
  });

  it("counts the files imported, and says when none could be", async () => {
    let rides = 2;
    const { rider } = await inSettings({}, { importFitFiles: async () => importOf(rides) });
    await rider.click(button("Import"));
    expect(await screen.findByText("2 rides added.")).toBeVisible();
    rides = 0;
    await rider.click(button("Import"));
    expect(await screen.findByText("Could not import the .fit files.")).toBeVisible();
  });

  it("does not take rides already imported for an error", async () => {
    const { rider } = await inSettings({}, { importFitFiles: async () => importOf(0, 2) });
    await rider.click(button("Import"));
    expect(await screen.findByText("2 rides already in Borduro.")).toBeVisible();
    expect(screen.queryByText(/Could not import/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says its version and its license, and opens the licenses of what it contains", async () => {
    const { rider, coach } = await inSettings();
    expect(screen.getByText(/^Borduro \d+\.\d+\.\d+, under the MIT License\./)).toBeVisible();
    await rider.click(button("Open-source licenses"));
    expect(coach.showLicenses).toHaveBeenCalledOnce();
  });

  it("does not say that Whisper hears the questions: the larger model may", async () => {
    await inSettings();
    expect(screen.getByText("Voice input")).toBeVisible();
  });

  it("computes the profile again when the period changes, not when the weight does", async () => {
    const { rider, coach } = await inSettings();
    vi.mocked(coach.getProfile).mockClear();
    await retype(rider, "Weight (optional)", "68");
    await rider.click(button("Save"));
    await screen.findByText("Settings saved.");
    expect(coach.getProfile).not.toHaveBeenCalled();
    await rider.click(screen.getByRole("radio", { name: "All time" }));
    await rider.click(button("Save"));
    await waitFor(() => expect(coach.getProfile).toHaveBeenCalledOnce());
  });

  it("dates the best powers typed by the rider, and computes the profile again with them", async () => {
    const app = await inSettings();
    vi.mocked(app.coach.getProfile).mockClear();
    await retype(app.rider, "Best 5 minutes", "300");
    expect(screen.getByText("Enter both powers, or leave both empty.")).toBeVisible();
    expect(button("Save")).toBeDisabled();
    await retype(app.rider, "Best 20 minutes", "250");
    await app.rider.click(button("Save"));
    await screen.findByText("Settings saved.");
    expect(app.settings.typedBests).toMatchObject({ best5min: 300, best20min: 250 });
    expect(app.coach.getProfile).toHaveBeenCalledOnce();

    await retype(app.rider, "Best 5 minutes", " ");
    await retype(app.rider, "Best 20 minutes", " ");
    await app.rider.click(button("Save"));
    await waitFor(() => expect(app.settings.typedBests).toBeUndefined());
    expect(app.coach.getProfile).toHaveBeenCalledTimes(2);
  });

  it("changes the day the best powers were typed only when they are typed again", async () => {
    const typedBests = { best5min: 300, best20min: 250, typedAtMs: Date.UTC(2026, 2, 14, 12) };
    const app = await inSettings({ typedBests });
    expect(screen.getByText(/^Typed on March 14, 2026, they count like a ride of that day/)).toBeVisible();
    expect(screen.queryByText("Changes not saved yet.")).toBeNull();
    await retype(app.rider, "Weight (optional)", "68");
    await app.rider.click(button("Save"));
    await screen.findByText("Settings saved.");
    expect(app.settings.typedBests).toEqual(typedBests);

    await retype(app.rider, "Best 5 minutes", "300");
    await app.rider.click(button("Save"));
    await screen.findByText("Settings saved.");
    expect(app.settings.typedBests?.typedAtMs).toBeGreaterThan(typedBests.typedAtMs);
    expect(screen.queryByText("Changes not saved yet.")).toBeNull();
  });

  it("applies the language and the theme at once", async () => {
    const app = await inSettings();
    await app.rider.click(screen.getByRole("radio", { name: "Dark" }));
    await waitFor(() => expect(document.documentElement).toHaveAttribute("data-theme", "dark"));
    await app.rider.click(screen.getByRole("radio", { name: "Français" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Réglages" })).toBeVisible();
    expect(app.settings).toMatchObject({ theme: "dark", language: "fr" });
  });

  it("writes a weight in its field the way of the language", async () => {
    const { rider } = await inSettings({ weightKg: 72.5 });
    expect(field("Weight (optional)")).toHaveValue("72.5");
    await rider.click(screen.getByRole("radio", { name: "Français" }));
    await screen.findByRole("heading", { level: 1, name: "Réglages" });
    expect(screen.getByDisplayValue("72,5")).toBeVisible();
    expect(screen.queryByText(t("Changes not saved yet.", undefined, "fr"))).toBeNull();
  });

  it("keeps nothing said in the former language", async () => {
    const { rider, coach } = await inSettings({ rivalsEnabled: true }, { getProfile: vi.fn(async () => ({ ok: false as const, error: "No rides found." })) });
    await rider.click(button("Test"));
    expect(await screen.findByText("Sauce answers.")).toBeVisible();
    await rider.click(screen.getByRole("radio", { name: "Français" }));
    await screen.findByRole("heading", { level: 1, name: "Réglages" });
    expect(screen.queryByText("Sauce answers.")).toBeNull();
    // The reason of the failure is asked for again.
    expect(coach.getProfile).toHaveBeenCalledTimes(2);
  });
});

describe("leaving the settings", () => {
  async function leaveWithChanges() {
    const app = await inSettings({ weightKg: 70 });
    await retype(app.rider, "Weight (optional)", "68");
    await app.rider.click(page("Profile"));
    expect(screen.getByText("Some changes are not saved.")).toBeVisible();
    return app;
  }
  const settingsShown = () => screen.queryByRole("heading", { level: 1, name: "Settings" });

  it("leaves at once when nothing changed", async () => {
    const { rider } = await inSettings();
    await rider.click(page("Profile"));
    await waitFor(() => expect(settingsShown()).toBeNull());
  });

  it("can save the changes first", async () => {
    const app = await leaveWithChanges();
    await app.rider.click(button("Save and leave"));
    await waitFor(() => expect(settingsShown()).toBeNull());
    expect(app.settings.weightKg).toBe(68);
  });

  it("can drop the changes", async () => {
    const app = await leaveWithChanges();
    await app.rider.click(button("Leave without saving"));
    await waitFor(() => expect(settingsShown()).toBeNull());
    expect(app.settings.weightKg).toBe(70);
  });

  it("can stay, with the changes still there", async () => {
    const { rider } = await leaveWithChanges();
    await rider.click(button("Stay"));
    expect(settingsShown()).toBeVisible();
    expect(screen.queryByText("Some changes are not saved.")).toBeNull();
    expect(field("Weight (optional)")).toHaveValue("68");
  });
});

describe("saved sensors", () => {
  const sensors = () => screen.getByRole("region", { name: "Saved sensors" });

  it("shows a sensor connected since the app opened", async () => {
    const { rider } = await openApp();
    await connectPower(rider);
    await rider.click(page("Settings"));
    expect(await within(sensors()).findByText("KICKR")).toBeVisible();
  });

  it("does not bring a forgotten sensor back", async () => {
    const app = await inSettings({ devices: { power: { id: "power-1", name: "KICKR" } } });
    await app.rider.click(within(sensors()).getByRole("button", { name: "Forget" }));
    expect(within(sensors()).queryByText("KICKR")).toBeNull();
    expect(app.settings.devices.power).toBeUndefined();

    await app.rider.click(page("Profile"));
    await app.rider.click(page("Settings"));
    await screen.findByRole("region", { name: "Saved sensors" });
    expect(within(sensors()).queryByText("KICKR")).toBeNull();
  });
});

describe("coach AI", () => {
  it("never shows the saved key, and warns when the address changes", async () => {
    const { rider } = await inSettings({ aiMode: "openai", openaiBaseUrl: "https://api.mistral.ai/v1", openaiKey: "secret-key" });
    const key = screen.getByLabelText("API key");
    expect(key).toHaveValue(SAVED_KEY_MASK);
    expect(screen.getByText("Key saved. Paste a new one to replace it.")).toBeVisible();
    await retype(rider, "API address", "https://example.org/v1");
    expect(screen.getByText(/The saved key was for the previous address/)).toBeVisible();
  });

  it("offers Grok with a key and a model but no address, and keeps each key when the choice changes", async () => {
    const app = await inSettings({ aiMode: "anthropic", anthropicKey: "sk-ant-secret" });
    const choose = (mode: string) => app.rider.selectOptions(screen.getByRole("combobox", { name: "Who phrases the answers" }), mode);
    await choose("grok");
    expect(screen.getByText(/only goes to xAI/)).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "API address" })).toBeNull();
    expect(screen.getByLabelText("Model")).toHaveValue("grok-4.7");
    expect(screen.getByLabelText("API key")).toHaveValue("");
    await app.rider.type(screen.getByLabelText("API key"), "xai-secret");
    await choose("anthropic");
    expect(screen.getByLabelText("API key")).toHaveValue(SAVED_KEY_MASK);
    await choose("grok");
    expect(screen.getByLabelText("API key")).toHaveValue("xai-secret");
    await app.rider.click(button("Save"));
    expect(await screen.findByText("Settings saved.")).toBeVisible();
    expect(app.settings).toMatchObject({ aiMode: "grok", anthropicKey: "sk-ant-secret", grokKey: "xai-secret" });
    expect(screen.getByLabelText("API key")).toHaveValue(SAVED_KEY_MASK);
  });

  it("refuses an address that would travel in clear", async () => {
    const { rider } = await inSettings({ aiMode: "openai" });
    await retype(rider, "API address", "http://example.org/v1");
    await rider.tab();
    expect(screen.getByText(/Start the address with https/)).toBeVisible();
    expect(button("Save")).toBeDisabled();
  });

  it("completes an address saved with the Enter key, without the browser's own bubble", async () => {
    const app = await inSettings({ aiMode: "openai" });
    await retype(app.rider, "API address", "api.mistral.ai/v1{Enter}");
    expect(await screen.findByText("Settings saved.")).toBeVisible();
    expect(app.settings.openaiBaseUrl).toBe("https://api.mistral.ai/v1");
  });

  it("asks for nothing once the rider goes without an AI", async () => {
    const app = await inSettings({ aiMode: "openai" });
    await retype(app.rider, "API address", "http://example.org/v1");
    expect(button("Save")).toBeDisabled();
    await app.rider.selectOptions(screen.getByRole("combobox", { name: "Who phrases the answers" }), "none");
    expect(screen.queryByRole("textbox", { name: "API address" })).toBeNull();
    expect(screen.queryByLabelText("API key")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Save and/ })).toBeNull();
    await app.rider.click(button("Save"));
    expect(await screen.findByText("Settings saved.")).toBeVisible();
    expect(app.settings.aiMode).toBe("none");
  });

  it("saves the choice, then shows the answer of the test", async () => {
    const app = await inSettings({ aiMode: "server" }, { checkCoach: async () => ({ ok: false, message: "The model did not answer." }) });
    await app.rider.selectOptions(screen.getByRole("combobox", { name: "Who phrases the answers" }), "local");
    await app.rider.click(button("Save and ask a test question"));
    expect(await screen.findByText("The model did not answer.")).toBeVisible();
    expect(app.settings.aiMode).toBe("local");
  });

  it("says when Grok comments, for Grok only", async () => {
    const { rider } = await inSettings({ aiMode: "grok" });
    expect(screen.getByText("Grok comments on your race after the ride.")).toBeVisible();
    for (const mode of AI_MODES.filter((other) => other !== "grok")) {
      await rider.selectOptions(screen.getByRole("combobox", { name: "Who phrases the answers" }), mode);
      expect(screen.queryByText(/^Grok comments on your race/)).toBeNull();
    }
  });

  it("recommends what was measured, whatever the choice", async () => {
    const { rider } = await inSettings();
    for (const mode of AI_MODES) {
      await rider.selectOptions(screen.getByRole("combobox", { name: "Who phrases the answers" }), mode);
      expect(screen.getByText("During a race: GPT-6 Luna, about 80% correct answers and none wrong in our tests; Gemini 3.5 Flash-Lite, 82% but 6% wrong; without a model, the computed answers.")).toBeVisible();
      expect(screen.getByText("After the ride: Grok 4.7, the most accurate in our tests (97% correct answers).")).toBeVisible();
      expect(screen.getByText("You can pick another model.")).toBeVisible();
    }
  });

  it("says both in French too", async () => {
    const { rider } = await inSettings({ aiMode: "grok" });
    await rider.click(screen.getByRole("radio", { name: "Français" }));
    await screen.findByRole("heading", { level: 1, name: "Réglages" });
    expect(screen.getByText("Grok commente ta course après la sortie.")).toBeVisible();
    expect(screen.getByText(/^En course\s: GPT-6 Luna, environ 80\s% de bonnes réponses et aucune fausse dans nos tests\s; Gemini 3\.5 Flash-Lite, 82\s% mais 6\s% de fausses\s; sans modèle, les réponses calculées\.$/)).toBeVisible();
    expect(screen.getByText(/^Après la sortie\s: Grok 4\.7, le plus juste dans nos tests \(97\s% de bonnes réponses\)\.$/)).toBeVisible();
    expect(screen.getByText("Tu peux choisir un autre modèle.")).toBeVisible();
  });
});

describe("test of the coach AI, while it waits", () => {
  const ASKING = "Asking the model a sample question…";
  const THINKING = /^The model is thinking/;
  const CLOUD = "https://api.example/v1";
  const LOCAL = "http://127.0.0.1:11434/v1";
  const pass = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

  /** A test started on a clock moved by hand, which ends when `answer` is called. */
  async function startTest(aiMode: Settings["aiMode"], saved: Partial<Settings> = {}, french = false) {
    let end: (result: Awaited<ReturnType<CoachApi["checkCoach"]>>) => void = () => undefined;
    const checkCoach = vi.fn<CoachApi["checkCoach"]>(() => new Promise((resolve) => { end = resolve; }));
    const { rider } = await inSettings({ ...saved, aiMode }, { checkCoach });
    if (french) {
      await rider.click(screen.getByRole("radio", { name: "Français" }));
      await screen.findByRole("heading", { level: 1, name: "Réglages" });
    }
    vi.useFakeTimers();
    fireEvent.click(button(aiMode === "server" ? t("Save and test") : t("Save and ask a test question")));
    await pass(0);
    expect(checkCoach).toHaveBeenCalledOnce();
    return (message: string) => act(async () => end({ ok: true, message }));
  }

  it.each([
    ["grok", {}, 45],
    ["local", { localBaseUrl: LOCAL }, 20],
    ["openai", { openaiBaseUrl: LOCAL }, 20],
  ] as const)("says that the model is thinking, and for how long at most: %s, %o", async (aiMode, saved, seconds) => {
    const answer = await startTest(aiMode, saved);
    await pass(5900);
    expect(screen.getByText(ASKING)).toBeVisible();
    await pass(100);
    expect(screen.getByText(`The model is thinking… This can take up to ${seconds} s.`)).toHaveAttribute("role", "status");
    expect(screen.queryByText(ASKING)).toBeNull();
    await answer("The model answered.");
    expect(screen.getByText("The model answered.")).toBeVisible();
    expect(screen.queryByText(THINKING)).toBeNull();
  });

  it.each([
    ["anthropic", {}],
    ["openai", { openaiBaseUrl: CLOUD }],
    ["local", { localBaseUrl: CLOUD }],
  ] as const)("does not say it of a cloud model, given up sooner: %s, %o", async (aiMode, saved) => {
    await startTest(aiMode, saved);
    await pass(10_000);
    expect(screen.getByText(ASKING)).toBeVisible();
    expect(screen.queryByText(THINKING)).toBeNull();
  });

  it("says it in French too", async () => {
    await startTest("grok", {}, true);
    await pass(6000);
    expect(screen.getByText("Le modèle réfléchit… Cela peut prendre jusqu’à 45 s.")).toBeVisible();
  });

  it("keeps an answer that came sooner", async () => {
    const answer = await startTest("grok");
    await pass(2000);
    await answer("The model answered.");
    await pass(10_000);
    expect(screen.getByText("The model answered.")).toBeVisible();
  });

  it("says nothing more once another AI is chosen", async () => {
    await startTest("grok");
    fireEvent.change(screen.getByRole("combobox", { name: "Who phrases the answers" }), { target: { value: "local" } });
    await pass(10_000);
    expect(screen.queryByText(THINKING)).toBeNull();
  });

  it("does not speak of a model for the Borduro server", async () => {
    await startTest("server");
    await pass(10_000);
    expect(screen.getByText("Testing the server…")).toBeVisible();
  });

  it("leaves no timer behind when the screen closes", async () => {
    await startTest("grok");
    const before = vi.getTimerCount();
    cleanup();
    expect(vi.getTimerCount()).toBeLessThan(before);
    expect(vi.getTimerCount()).toBe(0);
  });
});
