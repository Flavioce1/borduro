import { act, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { liveReadings } from "../../app/renderer/src/race/liveSensors";
import type { CoachApi } from "../../app/shared/api";
import type { Settings } from "../../app/shared/settings";
import type { ScreenReading } from "../../src/screen/tracker";
import { sensors } from "./bluetooth";
import { connectPower, openApp } from "./app";

const button = (name: string | RegExp) => screen.getByRole("button", { name });
/** One value under the key figures: its label and what is shown for it. */
const live = (label: string) => within(screen.getByRole("region", { name: "Live measures" })).getByText(label).parentElement;
const top = () => screen.getByRole("main").querySelector("header");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "performance", "setInterval", "clearInterval"], now: 1_800_000_000_000 });
  for (const metric of ["power", "hr", "cadence"] as const) liveReadings.clear(metric);
});

/** Lets the time go by; the race window looks at the numbers twice a second. */
const wait = (seconds: number) => act(async () => void vi.advanceTimersByTime(seconds * 1000));

/** The app with MyWhoosh detected, whose numbers are read on screen. */
async function withGame(saved: Partial<Settings> = {}, answers: Partial<CoachApi> = {}) {
  const app = await openApp({ recentKm: [20], alertsEnabled: false, readGameScreen: true, ...saved }, answers);
  await app.send("onScreenStatus", { game: "mywhoosh", state: "reading" });
  /** What the game shows now; a value given as undefined could not be read. */
  const show = async (over: Partial<ScreenReading> = {}) => {
    await app.send("onScreenReading", {
      game: "mywhoosh", atMs: Date.now(), distanceM: 100, distanceDecimals: 2, speedKmh: 36, speedDecimals: 0, powerW: 210, hr: 150, cadence: 90, ...over,
    });
    await wait(0.5);
  };
  const start = () => app.rider.click(button(/^(Start the race|Démarrer la course)$/));
  const finish = async () => {
    await app.rider.click(button(/^(Finish|Terminer)$/));
    await wait(1);
    await app.rider.click(button(/^(Confirm|Confirmer)$/));
  };
  return { ...app, show, start, finish };
}

describe("a race read on the screen of another game", () => {
  it("shows the strap and the trainer of the rider when the game has neither", async () => {
    const { rider, show, start } = await withGame();
    await connectPower(rider);
    await rider.click(button(/^Connect: Heart/));
    await start();
    await act(async () => {
      sensors.power?.onValue("cadence", 88);
      sensors.hr?.onValue("hr", 157);
    });
    await show({ hr: 0, cadence: 0 });
    expect(live("Heart rate")).toHaveTextContent("157bpm");
    expect(live("Cadence")).toHaveTextContent("88rpm");
  });

  it("offers to end the race once the distance typed by the rider is done", async () => {
    const { show, start } = await withGame();
    await show();
    await start();
    await show();
    await show({ distanceM: 19_990 });
    expect(button("Finish")).toBeVisible();
    await show({ distanceM: 20_010 });
    expect(top()).toHaveTextContent("Remaining0.0km");
    expect(button("Confirm")).toBeVisible();
  });

  it.each([
    ["en", "No pace plan: Borduro does not know the courses of MyWhoosh.", "Borduro does not see the other riders in MyWhoosh.", "MyWhoosh lag25 s"],
    ["fr", "Pas de plan d’allure : Borduro ne connaît pas les parcours de MyWhoosh.", "Borduro ne voit pas les autres coureurs dans MyWhoosh.", "Retard de MyWhoosh25 s"],
  ] as const)("never speaks of Zwift (%s)", async (language, plan, riders, lag) => {
    const { rider, show, start } = await withGame({ language });
    expect(screen.getByTestId("no-pace-plan")).toHaveTextContent(plan);
    expect(document.body).not.toHaveTextContent(/Zwift|Sauce/);
    await show();
    await start();
    await show();
    await rider.click(button(/^(Details|Détails)$/));
    await rider.click(button(/(Show the Nearby riders|Afficher les tableaux)/));
    expect(screen.getByRole("main")).toHaveTextContent(riders);
    await wait(24.5);
    expect(screen.getByRole("main")).toHaveTextContent(lag);
    expect(document.body).not.toHaveTextContent(/Zwift|Sauce/);
  });

  it.each([
    ["en", "A finish line: the coach manages your reserve to it.", "MyWhoosh is not read: the distance will not count down. Choose “Show its numbers”, or “Ride”.", "Show its numbers"],
    ["fr", "Avec une ligne d’arrivée : le coach t’aide à gérer ta réserve jusqu’au bout.", "MyWhoosh n’est pas lu : la distance ne se décomptera pas. Choisis « Afficher ses chiffres », ou « Sortie ».", "Afficher ses chiffres"],
  ] as const)("promises a finish only once the game is read (%s)", async (language, finishLine, notRead, read) => {
    const { rider, send } = await withGame({ language, readGameScreen: false });
    await send("onScreenStatus", { game: "mywhoosh", state: "idle" });
    await rider.click(button(/(Power meter|Capteur de puissance)$/));
    const help = () => document.getElementById("start-mode-help");
    expect(help()).toHaveTextContent(notRead);
    await rider.click(button(read));
    expect(help()).toHaveTextContent(finishLine);
  });

  it("says that the distance does not count down as long as the game does not give it", async () => {
    const { rider, show, start } = await withGame({ readGameScreen: false }, { screenStatus: async () => ({ game: "mywhoosh", state: "idle" }) });
    await connectPower(rider);
    await start();
    expect(top()).toHaveTextContent("MyWhoosh live");
    expect(top()).toHaveTextContent("Remaining—km");
    expect(top()).toHaveTextContent("The distance does not count down");
    await show();
    expect(top()).toHaveTextContent("Remaining19.9km");
    expect(top()).not.toHaveTextContent("The distance does not count down");
    // Its window has been hidden for longer than the last speed can stand for.
    await wait(100);
    expect(top()).toHaveTextContent("Remaining—km");
    expect(top()).toHaveTextContent("The distance does not count down");
  });

  it("does not start another race by itself on the ride just raced", async () => {
    const { rider, send, show, finish } = await withGame({ autoStartRace: true });
    const away = async (seconds: number) => {
      await send("onScreenStatus", { game: "mywhoosh", state: "searching" });
      await wait(seconds);
      await send("onScreenStatus", { game: "mywhoosh", state: "reading" });
    };
    await show({ distanceM: 20 });
    await show({ distanceM: 5000 });
    await finish();
    // The results hide the numbers, then the rider cools down.
    await away(180);
    await show({ distanceM: 5100 });
    await rider.click(await screen.findByRole("button", { name: "New race" }));
    await show({ distanceM: 5200 });
    expect(button("Start the race")).toBeVisible();
    // The next race, from zero.
    await away(180);
    await show({ distanceM: 20 });
    expect(button("Finish")).toBeVisible();
  });

  it("gives no reserve and no duration to a race whose power was never read", async () => {
    let exported = "";
    const { rider, show, start, finish } = await withGame({}, { exportJournal: async (text) => (exported = text) });
    const powerW = undefined;
    await show({ powerW });
    await start();
    for (const distanceM of [110, 120, 130]) await show({ distanceM, powerW });
    expect(screen.getByRole("region", { name: "Key measures" })).toHaveTextContent("W′ reserve—%Power · 30 s—WNo data");
    await finish();
    expect(await screen.findByTestId("share-image")).toHaveTextContent("A picture with the figures. It is made on this computer");
    await rider.click(button("Open history"));
    const saved = await screen.findByRole("table", { name: "Saved races" });
    expect(within(saved).getAllByRole("cell").slice(1).map((cell) => cell.textContent)).toEqual(["—", "—"]);
    await rider.click(button("Export"));
    expect(exported).toContain("MyWhoosh live · 20.0 km target");
    expect(exported).not.toMatch(/Duration|reserve/);
  });

  it("says what the image of the race holds: never a course", async () => {
    const { show, start, finish } = await withGame();
    await show();
    await start();
    // The curve takes a point every 5 s.
    for (let s = 1; s <= 12; s++) {
      await show({ distanceM: 100 + 10 * s });
      await wait(0.5);
    }
    await finish();
    expect(await screen.findByTestId("share-image")).toHaveTextContent("A picture with the figures and the power curve. It is made on this computer");
  });

  it("shows no heart rate and no cadence when nothing measures them", async () => {
    const { show, start } = await withGame();
    await show({ hr: 0, cadence: 0 });
    await start();
    await show({ hr: 0, cadence: 0 });
    expect(live("Speed")).toHaveTextContent("36km/h");
    expect(live("Heart rate")).toHaveTextContent("No data");
    expect(live("Cadence")).toHaveTextContent("No data");
  });

  it("does not pass its last numbers for those of now once it is no longer read", async () => {
    const { show, start } = await withGame();
    await show();
    await start();
    await show({ distanceM: 400, speedKmh: 41 });
    expect(live("Speed")).toHaveTextContent("41km/h");
    expect(top()).toHaveTextContent("MyWhoosh live · screen");
    expect(top()).toHaveTextContent("Remaining19.6kmDistance0.40km");
    // The game's window is minimized: the distance is an estimate from the last speed, and the speed is not known.
    await wait(20);
    expect(live("Speed")).toHaveTextContent("—km/h");
    expect(top()).toHaveTextContent("MyWhoosh · not read");
    expect(live("Heart rate")).toHaveTextContent("Not read");
    expect(screen.getByRole("region", { name: "Key measures" })).toHaveTextContent("Power · 30 s—WNot read");
    expect(top()).toHaveTextContent("Remaining≈ 19.4kmDistance≈ 0.6km");
    await show({ distanceM: 640, speedKmh: 38 });
    expect(live("Speed")).toHaveTextContent("38km/h");
    expect(top()).toHaveTextContent("MyWhoosh live · screen");
    expect(top()).toHaveTextContent("Remaining19.4kmDistance0.64km");
  });

  it("shows the same power and speed in the table as beside it", async () => {
    const { rider, show, start } = await withGame();
    await connectPower(rider);
    await start();
    await show();
    await act(async () => sensors.power?.onValue("power", 240));
    // In a descent, after five minutes on the flat.
    await show({ speedKmh: 52, trendSpeedKmh: 33.4, powerW: 236 });
    await rider.click(button(/Show the Nearby riders/));
    const mine = () => within(screen.getByRole("table", { name: "My live data" })).getAllByRole("cell").map((cell) => cell.textContent);
    expect(screen.getByRole("region", { name: "Key measures" })).toHaveTextContent("236 W now");
    expect(live("Speed")).toHaveTextContent("52km/h");
    expect(mine()).toEqual([expect.stringMatching(/^236 W/), expect.anything(), "150 bpm", "90 rpm", "52 km/h"]);
    await wait(20);
    expect(live("Speed")).toHaveTextContent("—km/h");
    expect(mine().at(-1)).toBe("—");
  });

  it("says the same in large letters, in the window and in the review", async () => {
    const { show, start, finish } = await withGame({ alertsEnabled: true });
    await show();
    await start();
    await show();
    await wait(15);
    const said = "The game's power is no longer read: the numbers are paused.";
    const advice = screen.getByRole("region", { name: "Coach advice" });
    expect(advice).toHaveTextContent(said);
    expect(within(advice).getByRole("heading")).toHaveTextContent("Not read");
    await finish();
    const kept = (await screen.findByText(said)).closest("li");
    expect(kept).toHaveTextContent(`AlertNot read${said}`);
  });
});
