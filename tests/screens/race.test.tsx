import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CoachApi, PhraseMessage } from "../../app/shared/api";
import type { Settings } from "../../app/shared/settings";
import type { NearbyRider } from "../../src/rivals/types";
import { connectPower, later, openApp, pedal, PROFILE, race } from "./app";
import { sensors } from "./bluetooth";

const advice = () => screen.getByRole("region", { name: "Coach advice" });
const measures = () => screen.getByRole("region", { name: "Key measures" });
const button = (name: string | RegExp) => screen.getByRole("button", { name });

/** Starts a race of 20 km with a power meter, and 10 km left to ride. */
async function inRace(saved: Partial<Settings> = {}, answers: Partial<CoachApi> = {}) {
  const app = await openApp({ recentKm: [20], alertsEnabled: false, ...saved }, answers);
  await connectPower(app.rider);
  await app.rider.click(button("Start the race"));
  await app.rider.click(await screen.findByRole("button", { name: "Details" }));
  await app.rider.type(screen.getByRole("textbox", { name: "Correct the remaining distance (km)" }), "10");
  await app.rider.click(button("OK"));
  // 36 km/h in the game: without a speed, the coach cannot tell how long is left and gives no verdict.
  const now = Date.now();
  const progress = { distanceM: 10_000, speedKmh: 36, trendSpeedKmh: 36, lastSampleMs: now, rideStartMs: now };
  await app.send("onGameProgress", { progress, fileMtimeMs: now, writeIntervalS: undefined });
  await pedal(200);
  return app;
}
type Race = Awaited<ReturnType<typeof inRace>>;

async function ask(rider: Race["rider"], question: string) {
  await rider.click(button("Other question"));
  await rider.type(screen.getByRole("textbox", { name: "Your question" }), `${question}{Enter}`);
}

async function finish(rider: Race["rider"]) {
  await rider.click(button("Finish"));
  later(600);
  await rider.click(button("Confirm"));
  await screen.findByRole("heading", { level: 1, name: "Race review" });
}

describe("race window", () => {
  it("shows the distance left, the reserve and the power", async () => {
    await inRace();
    await waitFor(() => expect(within(measures()).getByText("200 W now")).toBeVisible());
    expect(within(measures()).getByText("100")).toBeVisible();
    expect(screen.getByText("Remaining").parentElement).toHaveTextContent("10.0km");
  });

  it.each(["none", "grok"] as const)("answers the attack button with a verdict and the computed figures, without any model: %s", async (aiMode) => {
    const { rider, coach } = await inRace({ aiMode, grokKey: "xai-secret" });
    await rider.click(button(/^Attack\?/));
    await waitFor(() => expect(within(advice()).getByRole("heading")).toHaveTextContent(/^(Yes|Partly|No)$/));
    expect(advice()).toHaveTextContent(/\d+ W/);
    expect(advice()).not.toHaveTextContent("Coach is answering…");
    expect(coach.phrase).not.toHaveBeenCalled();
    expect(screen.queryByText(/computed locally/)).toBeNull();
  });

  it("keeps the computed figures when the model fails, and says so in the details", async () => {
    const { rider, coach } = await inRace({ aiMode: "server" });
    await rider.click(button(/^Attack\?/));
    expect(await screen.findByText(/computed locally/)).toBeVisible();
    expect(advice()).toHaveTextContent(/\d+ W/);
    expect(coach.phrase).toHaveBeenCalledOnce();
    expect(advice()).not.toHaveTextContent("Coach is answering…");
  });

  it("shows the warning that comes before a verdict", async () => {
    const rider = { ...PROFILE.rider, maxHrSeen: 190 };
    const app = await openApp({ startMode: "ride", alertsEnabled: false }, { getProfile: async () => ({ ...PROFILE, rider }) });
    await connectPower(app.rider);
    await app.rider.click(button("Connect: Heart rate monitor"));
    await app.rider.click(await screen.findByRole("button", { name: "Start the ride" }));
    await pedal(200);
    await act(async () => sensors.hr?.onValue("hr", 188));
    await ask(app.rider, "am I in zone 3?");
    await waitFor(() => expect(within(advice()).getByRole("heading")).toHaveTextContent(/^Yes$/));
    expect(advice()).toHaveTextContent("Heart rate at your highest, ease off. Yes: zone 3 (tempo) at 200 W.");
  });

  it("shows the computed answer at once, then the sentence of the model", async () => {
    let reply: (message: PhraseMessage) => void = () => undefined;
    const { rider } = await inRace({ aiMode: "server" }, { phrase: () => new Promise((resolve) => { reply = resolve; }) });
    await rider.click(button(/^Status\?/));
    expect(advice()).toHaveTextContent("Coach is answering…");
    expect(advice()).toHaveTextContent(/reserve/i);
    await act(async () => reply({ text: "You are doing well, keep it steady.", ms: 300 }));
    expect(advice()).toHaveTextContent("You are doing well, keep it steady.");
    expect(advice()).not.toHaveTextContent("Coach is answering…");
  });

  it("takes the keyboard when it opens", async () => {
    const { rider } = await openApp({ recentKm: [20] });
    await connectPower(rider);
    await rider.click(button("Start the race"));
    expect(await screen.findByRole("main", { name: "Race in progress" })).toHaveFocus();
  });

  it("tells a screen reader the headline, then the whole sentence once", async () => {
    let reply: (message: PhraseMessage) => void = () => undefined;
    const { rider } = await inRace({ aiMode: "server", voiceEnabled: false }, { phrase: () => new Promise((resolve) => { reply = resolve; }) });
    const announced = screen.getByTestId("advice-announcement");
    expect(announced).toBeEmptyDOMElement();
    await rider.click(button(/^Status\?/));
    const headline = within(advice()).getByRole("heading").textContent;
    expect(announced.textContent).toBe(headline);
    await act(async () => reply({ text: "You are doing well, keep it steady.", ms: 300 }));
    expect(announced.textContent).toBe(`${headline}. You are doing well, keep it steady.`);
  });

  it("says that data is missing rather than giving a verdict", async () => {
    const app = await openApp({ recentKm: [20], alertsEnabled: false });
    await connectPower(app.rider);
    await app.rider.click(button("Start the race"));
    await app.rider.click(await screen.findByRole("button", { name: /^Attack\?/ }));
    await waitFor(() => expect(within(advice()).getByRole("heading")).toHaveTextContent("Not enough data"));
    expect(app.coach.phrase).not.toHaveBeenCalled();
  });

  it("takes a typed question, and gives the keyboard back to the button on Escape", async () => {
    const { rider } = await inRace();
    await rider.click(button("Other question"));
    const field = screen.getByRole("textbox", { name: "Your question" });
    expect(field).toHaveFocus();
    expect(button("Send")).toBeDisabled();
    await rider.keyboard("{Escape}");
    expect(button("Other question")).toHaveFocus();

    await ask(rider, "can I do 1500 W?");
    await waitFor(() => expect(within(advice()).getByRole("heading")).toHaveTextContent(/^No$/));
  });

  it("asks the questions of the global shortcuts", async () => {
    const { send } = await inRace();
    await send("onShortcutAsk", "can I attack?");
    await waitFor(() => expect(within(advice()).getByRole("heading")).toHaveTextContent(/^(Yes|Partly|No)$/));
  });

  it("explains why the microphone does not open", async () => {
    const { rider } = await inRace();
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), {
      mediaDevices: { getUserMedia: () => Promise.reject(new DOMException("denied", "NotAllowedError")) },
    }));
    await rider.click(button(/^Ask by voice/));
    expect(await screen.findByText("Borduro may not use the microphone: allow it in the system's privacy settings.")).toBeVisible();
    expect(button(/^Ask by voice/)).toBeEnabled();
  });

  it("remembers that the coach was muted", async () => {
    const { rider, coach } = await inRace({ voiceEnabled: true });
    await rider.click(button("Mute the coach"));
    expect(button("Unmute the coach")).toBeVisible();
    expect(coach.setSettings).toHaveBeenLastCalledWith({ voiceEnabled: false });
  });

  it("lists the riders around, and keeps those ahead on request", async () => {
    const { rider, send, coach } = await inRace();
    const near = (id: string, name: string, gapS: number): NearbyRider => ({ id, name, gapS, powerW: 240 });
    await send("onRivals", { updatedAtMs: Date.now(), source: "sauce", nearby: [near("1", "Ahead Rider", 8), near("2", "Same Group", 0.5), near("3", "Dropped Rider", -12)] });
    await rider.click(button(/Show the Nearby riders/));
    expect(coach.setRaceExpanded).toHaveBeenLastCalledWith(true);
    const table = screen.getByRole("table", { name: "Nearby riders, live" });
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    await rider.click(screen.getByRole("radio", { name: "Ahead" }));
    expect(within(table).getByText("Ahead Rider")).toBeVisible();
    expect(within(table).queryByText("Same Group")).toBeNull();
    expect(within(table).queryByText("Dropped Rider")).toBeNull();
  });

  it("says where the riders around come from while there are none", async () => {
    const { rider } = await inRace();
    await rider.click(button(/Show the Nearby riders/));
    const around = screen.getByRole("region", { name: "Nearby riders" });
    expect(around).toHaveTextContent("In Zwift, the riders around you show here when the Sauce for Zwift app is running");
  });
});

describe("end of the race", () => {
  it("never ends on a double click", async () => {
    const { rider, coach } = await inRace();
    await rider.dblClick(button("Finish"));
    expect(advice()).toBeVisible();
    expect(coach.saveRace).not.toHaveBeenCalled();
  });

  it("opens the review, and saves the race with the rating of each answer", async () => {
    const { rider, coach, races } = await inRace();
    await ask(rider, "can I do 1500 W?");
    later(5000);
    await pedal(200);
    await rider.click(button(/^Status\?/));
    await waitFor(() => expect(within(advice()).getByRole("heading")).toHaveTextContent("Analysis"));
    await finish(rider);
    expect(coach.setWindowMode).toHaveBeenLastCalledWith("normal");
    await waitFor(() => expect(coach.clearRaceInProgress).toHaveBeenCalled());

    const [first, second] = screen.getAllByRole("listitem");
    expect(first).toHaveTextContent("can I do 1500 W?");
    expect(second).toHaveTextContent("how am I doing?");
    await rider.click(within(first!).getByRole("button", { name: "Not useful" }));
    await rider.click(within(second!).getByRole("button", { name: "Useful" }));
    expect(screen.getByText("1 of 2 rated useful")).toBeVisible();
    expect(races).toHaveLength(1);
    expect(races[0]?.exchanges.map((e) => [e.question, e.useful])).toEqual([["can I do 1500 W?", false], ["how am I doing?", true]]);

    // The same button again takes the rating back.
    await rider.click(within(first!).getByRole("button", { name: "Not useful" }));
    expect(races[0]?.exchanges[0]?.useful).toBeUndefined();

    const blowUp = screen.getByRole("group", { name: "Did the coach make you blow up?" });
    await rider.click(within(blowUp).getByRole("button", { name: "No" }));
    expect(races[0]?.bonked).toBe(false);
  });

  it("keeps the race in progress until its report is on disk", async () => {
    const { rider, coach } = await inRace();
    vi.mocked(coach.saveRace).mockRejectedValueOnce(new Error("Disk full"));
    await finish(rider);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save the race report to the local history.");
    expect(coach.clearRaceInProgress).not.toHaveBeenCalled();

    await rider.click(button("Try again"));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(coach.clearRaceInProgress).toHaveBeenCalledOnce();
  });
});

describe("a ride", () => {
  it("is called a ride from its window to its review, and the next one is a ride too", async () => {
    const { rider } = await openApp();
    await connectPower(rider);
    await rider.click(screen.getByRole("radio", { name: "Ride" }));
    await rider.click(button("Start the ride"));
    await screen.findByRole("main", { name: "Ride in progress" });
    expect(advice()).toHaveTextContent("Ask a question during the ride.");
    await pedal(200);
    await rider.click(button("Finish"));
    later(600);
    await rider.click(button("Confirm"));
    await screen.findByRole("heading", { level: 1, name: "Ride review" });
    expect(advice()).toHaveTextContent("No questions asked during this ride.");
    await rider.click(button("New ride"));
    expect(screen.getByRole("heading", { level: 1, name: "Prepare a ride" })).toBeVisible();
  });

  it("is called a ride in the history too, above its curves", async () => {
    const { rider, races } = await openApp();
    races.push(race({ mode: "ride", trace: { startS: 0, stepS: 5, cp: 250, power: [200, 210], hr: [null, null], reserve: [100, 100] } }));
    await rider.click(button("History"));
    await rider.click(within(await screen.findByRole("table", { name: "Saved races" })).getByRole("button"));
    expect(screen.getByRole("heading", { name: "Ride curves" })).toBeVisible();
  });
});

describe("a race without a game", () => {
  it("answers the attack button from the reserve, and does not count down a distance the rider types", async () => {
    const { rider, send } = await openApp({ recentKm: [20], alertsEnabled: false });
    await connectPower(rider);
    await rider.click(button("Start the race"));
    await rider.click(await screen.findByRole("button", { name: "Details" }));
    await pedal(200);
    await rider.click(button(/^Attack\?/));
    await waitFor(() => expect(within(advice()).getByRole("heading")).toHaveTextContent("Partly"));
    expect(advice()).toHaveTextContent("300 W for 6 min 40 s at most. Without your distance to go, this ignores the finish.");

    const remaining = () => screen.getByText("Remaining").parentElement;
    const still = () => screen.queryByText("The distance does not count down");
    expect(remaining()).toHaveTextContent(/^Remaining—km$/);
    expect(still()).toBeVisible();
    await rider.type(screen.getByRole("textbox", { name: "Correct the remaining distance (km)" }), "5");
    await rider.click(button("OK"));
    // As typed, without the "≈" of a distance that moves on.
    expect(remaining()).toHaveTextContent(/^Remaining5\.0km$/);
    expect(still()).toBeVisible();

    // The game was only late: its speed moves the distance on.
    const now = Date.now();
    await send("onGameProgress", { progress: { distanceM: 800, speedKmh: 36, trendSpeedKmh: 36, lastSampleMs: now, rideStartMs: now }, fileMtimeMs: now, writeIntervalS: undefined });
    await waitFor(() => expect(still()).toBeNull());
  });

  it("names no game, from the race window to the history, where older races still read as Zwift", async () => {
    const { rider, races } = await openApp({ recentKm: [20] });
    races.push(race());
    await connectPower(rider);
    await rider.click(button("Start the race"));
    expect(await screen.findByText("Sensors only")).toBeVisible();
    await pedal(200);
    await finish(rider);
    expect(screen.getByText("Sensors only · 20.0 km target")).toBeVisible();
    await rider.click(button("Open history"));
    const saved = await screen.findByRole("table", { name: "Saved races" });
    expect(within(saved).getAllByText(/km target$/).map((label) => label.textContent)).toEqual(["Sensors only · 20.0 km target", "Zwift live · 23.5 km target"]);
  });

  it("speaks neither of Zwift nor of a course, and gives no reserve before the first power", async () => {
    const { rider } = await openApp({ recentKm: [20] });
    await connectPower(rider);
    await rider.click(button("Start the race"));
    expect(measures()).toHaveTextContent("W′ reserve—%");
    await pedal(200);
    await waitFor(() => expect(measures()).toHaveTextContent("W′ reserve100%"));
    await rider.click(button(/Show the Nearby riders/));
    expect(screen.getByRole("main")).toHaveTextContent("Borduro sees no game on this computer, so no other riders either.");
    expect(screen.getByRole("main")).not.toHaveTextContent(/Zwift|Sauce/);
    await finish(rider);
    expect(await screen.findByTestId("share-image")).toHaveTextContent("A picture with the figures. It is made on this computer");
  });
});

describe("history", () => {
  it("counts the races and the rides, without a goal", async () => {
    const { rider, races } = await openApp();
    races.push(race({ exchanges: [{ atS: 1301, question: "How am I doing?", quickText: "Reserve at 60%.", ms: 300 }] }), race({ date: "2026-03-01T18:00:00.000Z", mode: "ride" }));
    await rider.click(button("History"));
    const summary = await screen.findByRole("region", { name: "History summary" });
    expect(summary).toHaveTextContent(/^Races and rides2Useful tips/);
    expect(within(summary).getByText("Slowest response")).toBeVisible();
  });

  it("opens a race, and deletes it only once confirmed", async () => {
    const { rider, races, coach } = await openApp();
    races.push(race({ exchanges: [{ atS: 1301, question: "How am I doing?", quickText: "Reserve at 60%.", useful: true }] }), race({ date: "2026-03-01T18:00:00.000Z" }));
    await rider.click(button("History"));
    const saved = await screen.findByRole("table", { name: "Saved races" });
    document.documentElement.scrollTop = 400;
    await rider.click(within(saved).getAllByRole("button")[0]!);
    expect(screen.getByText("Reserve at 60%.")).toBeVisible();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(document.documentElement.scrollTop).toBe(0);

    await rider.dblClick(button("Delete"));
    expect(coach.deleteRace).not.toHaveBeenCalled();
    later(600);
    await rider.click(button("Confirm delete"));
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Race history");
    expect(within(screen.getByRole("table", { name: "Saved races" })).getAllByRole("button")).toHaveLength(1);
  });

  it("is exported in the words of the rider, not with the names the code gives a verdict or an alert", async () => {
    const exportJournal = vi.fn(async (_markdown: string) => "journal.md");
    const { rider, races } = await openApp({ language: "fr" }, { exportJournal });
    races.push(race({
      exchanges: [{ atS: 1301, question: "Attaquer", quickText: "Tiens 300 W.", verdict: "go" }],
      alerts: [{ atS: 1500, rule: "climb-ahead", text: "Garde de la réserve." }],
    }));
    await rider.click(button("Journal"));
    await rider.click(await screen.findByRole("button", { name: "Exporter" }));
    const lines = exportJournal.mock.calls[0]![0].split("\n").map((line) => line.replace(/\s/g, " "));
    expect(lines).toContain("  - 21:41 [Oui] « Attaquer » → Tiens 300 W.");
    expect(lines).toContain("  - 25:00 [Alerte · Montée en vue] Garde de la réserve.");
  });

  it("opens every screen from its top, with the keyboard on its title", async () => {
    const { rider } = await openApp();
    for (const name of ["Profile", "History", "Settings", "Start"]) {
      document.documentElement.scrollTop = 400;
      await rider.click(button(name));
      expect(document.documentElement.scrollTop).toBe(0);
      expect(document.activeElement?.tagName).toBe("H1");
    }
  });
});
