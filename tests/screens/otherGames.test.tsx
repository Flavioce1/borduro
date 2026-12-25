import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CoachApi } from "../../app/shared/api";
import type { Settings } from "../../app/shared/settings";
import type { ScreenReading } from "../../src/screen/tracker";
import { sensors } from "./bluetooth";
import { connectPower, openApp } from "./app";

const button = (name: string | RegExp) => screen.getByRole("button", { name });
/** One value under the key figures: its label and what is shown for it. */
const live = (label: string) => within(screen.getByRole("region", { name: "Live measures" })).getByText(label).parentElement;

/** The race window looks at the numbers four times a second: waits for those just sent. */
const shown = (speed = "36km/h") => waitFor(() => expect(live("Speed")).toHaveTextContent(speed));

/** A race of 20 km in MyWhoosh, whose numbers are read on screen. */
async function inRace(first: Partial<ScreenReading> = {}, saved: Partial<Settings> = {}, answers: Partial<CoachApi> = {}, connect: (app: Awaited<ReturnType<typeof openApp>>) => Promise<void> = async () => undefined) {
  const app = await openApp({ recentKm: [20], alertsEnabled: false, readGameScreen: true, ...saved }, answers);
  await connect(app);
  await app.send("onScreenStatus", { game: "mywhoosh", state: "reading" });
  /** What the game shows now; a value given as undefined could not be read. */
  const show = (over: Partial<ScreenReading> = {}) => app.send("onScreenReading", {
    game: "mywhoosh", atMs: Date.now(), distanceM: 100, distanceDecimals: 2, speedKmh: 36, speedDecimals: 0, powerW: 210, hr: 150, cadence: 90, ...over,
  });
  await show(first);
  await app.rider.click(button(/^(Start the race|Lancer la course)$/));
  await show(first);
  return { ...app, show };
}

describe("a race read on the screen of another game", () => {
  it("shows the strap and the trainer of the rider when the game has neither", async () => {
    const connect = async ({ rider }: { rider: Parameters<typeof connectPower>[0] }) => {
      await connectPower(rider);
      await rider.click(button(/^Connect: Heart/));
    };
    const { show } = await inRace({ hr: 0, cadence: 0 }, {}, {}, connect);
    await act(async () => {
      sensors.power?.onValue("cadence", 88);
      sensors.hr?.onValue("hr", 157);
    });
    await show({ hr: 0, cadence: 0 });
    await shown();
    expect(live("Heart rate")).toHaveTextContent("157bpm");
    expect(live("Cadence")).toHaveTextContent("88rpm");
  });

  it("shows no heart rate and no cadence when nothing measures them", async () => {
    await inRace({ hr: 0, cadence: 0 });
    await shown();
    expect(live("Heart rate")).toHaveTextContent("No data");
    expect(live("Cadence")).toHaveTextContent("No data");
  });
});
