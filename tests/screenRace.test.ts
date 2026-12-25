import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SensorEvents } from "../app/renderer/src/ble/sensors";
import { RaceEngine } from "../app/renderer/src/race/engine";
import { connect, disconnect, liveReadings } from "../app/renderer/src/race/liveSensors";
import { setLanguage } from "../app/shared/i18n";
import type { ScreenStatus } from "../app/shared/screen";
import type { CriticalPowerModel } from "../src/engine/criticalPower";
import { WBalanceTracker } from "../src/engine/wBalance";
import type { ScreenReading } from "../src/screen/tracker";

/** The power meter connected to Borduro, when there is one. */
let trainer: SensorEvents;
vi.mock("../app/renderer/src/ble/sensors", () => ({
  connectSensor: async (_kind: string, events: SensorEvents) => {
    trainer = events;
    return { name: "Trainer", disconnect: () => undefined };
  },
}));

/** A race whose numbers are read in the game's window, about once a second, against the truth. */
describe("the numbers of a race read on screen", () => {
  const model: CriticalPowerModel = { cp: 250, wPrime: 20_000 };
  let onScreen: (r: ScreenReading) => void;
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    for (const metric of ["power", "hr", "cadence"] as const) liveReadings.clear(metric);
    vi.stubGlobal("window", {
      addEventListener: () => undefined,
      coach: {
        autosaveRace: async () => undefined,
        logSensorEvent: () => undefined,
        expectBle: () => undefined,
        onBleDevices: () => () => undefined,
        onCoachDelta: () => () => undefined,
        onGameProgress: () => () => undefined,
        onScreenReading: (cb: typeof onScreen) => ((onScreen = cb), () => undefined),
        onScreenStatus: () => () => undefined,
        screenStatus: async (): Promise<ScreenStatus> => ({ state: "idle" }),
        onRivals: () => () => undefined,
        onCourse: () => () => undefined,
        getLiveGame: async () => ({}),
        phrase: async () => ({ error: "No model in the tests", ms: 0 }),
      },
    });
  });
  afterEach(() => {
    disconnect("power");
    setLanguage("en");
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const race = (raceDistanceM = 40_000, alerts = false) => {
    const engine = new RaceEngine(model, raceDistanceM, { kind: "sensors" }, () => undefined, undefined, undefined, undefined, "race", alerts);
    engine.start();
    return engine;
  };
  const reading = (over: Partial<ScreenReading> = {}): ScreenReading => ({
    game: "mywhoosh", atMs: Date.now(), distanceM: 5000, distanceDecimals: 2, speedKmh: 36, powerW: 210, hr: 150, cadence: 90, ...over,
  });

  it("keeps counting the reserve when one picture in two or three cannot be read", () => {
    const engine = race();
    const truth = new WBalanceTracker(model);
    // Ten minutes, 30 s at 400 W then 30 s at 150 W; the seconds between two readings, as seen next to a real window.
    const powerAt = (s: number) => (s % 60 < 30 ? 400 : 150);
    const holes = [1, 3, 6, 1, 4, 5, 2, 1, 6, 3];
    let next = 0;
    for (let s = 0, i = 0; s <= 600; s++) {
      if (s === next) {
        onScreen(reading({ powerW: powerAt(s), distanceM: 5000 + 10 * s }));
        next += holes[i++ % holes.length]!;
      }
      truth.update(powerAt(s), 1);
      vi.advanceTimersByTime(1000);
    }
    expect(Math.abs(engine.session.balancePercent - truth.percent)).toBeLessThan(10);
    expect(engine.session.average(30)).toBeDefined();
    expect(engine.journal().summary.gapS).toBe(0);
    expect(engine.journal().summary.avgPower).toBeCloseTo(275, -1);
    engine.stop();
  });

  it("does not take the seconds between two readings for a lost sensor", () => {
    const engine = race();
    const status = () => {
      const { power, hr, cadence } = engine.readings.snapshot(Date.now());
      return [power.status, hr.status, cadence.status];
    };
    onScreen(reading());
    // A slow computer: one picture in three seconds, and as long to read it.
    vi.advanceTimersByTime(4900);
    expect(status()).toEqual(["ok", "ok", "ok"]);
    // The window shows them no longer than that either: everything read on screen stops being current at once.
    vi.advanceTimersByTime(200);
    expect(status()).toEqual(["stale", "stale", "stale"]);
    expect(engine.onScreen(Date.now())).toBeUndefined();
    engine.stop();
  });

  it.each([
    ["en", "The game's power is no longer read: the numbers are paused.", "Power is back: the numbers are live again.", "No answer: the game's power has not been read for 20 s."],
    ["fr", "La puissance du jeu n’est plus lue : les chiffres sont en pause.", "La puissance est revenue : les chiffres repartent.", "Pas de réponse : la puissance du jeu n'est plus lue depuis 20 s."],
  ] as const)("says that the game is no longer read, not that a sensor is lost (%s)", async (language, unread, back, answer) => {
    setLanguage(language);
    const engine = race(40_000, true);
    const ride = (seconds: number) => {
      for (let s = 0; s < seconds; s++) {
        onScreen(reading());
        vi.advanceTimersByTime(1000);
      }
    };
    ride(30);
    // The game's window is minimized for two minutes.
    vi.advanceTimersByTime(19_000);
    expect((await engine.ask(language === "fr" ? "je peux attaquer ?" : "can I attack?")).quickText).toBe(answer);
    vi.advanceTimersByTime(101_000);
    ride(60);
    // One cause, one alert: the heart rate was read in the same window.
    expect(engine.alerts.map((a) => a.text)).toEqual([unread, back]);
    // Hidden again, for half a minute: its return is said although the alert is recent.
    vi.advanceTimersByTime(30_000);
    ride(60);
    expect(engine.alerts.map((a) => a.text)).toEqual([unread, back, unread, back]);
    engine.stop();
  });

  it("does not look for the numbers of the last game in the next race", async () => {
    await connect("power");
    const first = race();
    for (let s = 0; s < 30; s++) {
      onScreen(reading({ powerW: 0 }));
      vi.advanceTimersByTime(1000);
    }
    first.stop();
    vi.advanceTimersByTime(600_000);
    // In Zwift this time: the trainer is there, and nothing gives a heart rate.
    const next = race(40_000, true);
    for (let s = 0; s < 60; s++) {
      trainer.onValue("power", 220);
      vi.advanceTimersByTime(1000);
    }
    expect(next.readings.get("hr", Date.now()).status).toBe("missing");
    expect(next.alerts.map((a) => a.text)).toEqual([]);
    next.stop();
  });

  it.each([
    ["en", "Heart rate signal lost.", "Heart rate is back."],
    ["fr", "Signal cardio perdu.", "Le cardio est revenu."],
  ] as const)("says that the strap is lost when the game falls to 0 bpm (%s)", (language, lost, back) => {
    setLanguage(language);
    const engine = race(40_000, true);
    const ride = (seconds: number, hr: number) => {
      for (let s = 0; s < seconds; s++) {
        onScreen(reading({ hr }));
        vi.advanceTimersByTime(1000);
      }
    };
    ride(30, 150);
    ride(60, 0);
    expect(engine.readings.get("hr", Date.now())).toMatchObject({ status: "stale" });
    expect(engine.readings.get("hr", Date.now())).not.toHaveProperty("onScreen");
    ride(30, 151);
    expect(engine.alerts.map((a) => a.text)).toEqual([lost, back]);
    engine.stop();
  });

  it.each([
    ["en", "can I attack?", /^(Yes|Partly): \d+ W for (about )?\d+ min/, "can I hold 300 W to the finish?", "Partly: 300 W for 6 min 40 s at most."],
    ["fr", "je peux attaquer ?", /^(Oui|Partiel) : \d+ W pendant \d+ min/, "je peux tenir 300 W jusqu'à l'arrivée ?", "Partiel : 300 W pendant 6 min 40 s maximum."],
  ] as const)("keeps answering past the distance typed by the rider, and says nothing of the results page (%s)", async (language, attack, attackAnswer, hold, holdAnswer) => {
    setLanguage(language);
    const engine = race(5000, true);
    for (let m = 0; m <= 5200; m += 10) {
      onScreen(reading({ distanceM: m }));
      vi.advanceTimersByTime(1000);
    }
    expect(engine.progress()?.remainingM).toBe(0);
    // The line may be a little further than the distance typed: no finish to time, but a power and a reserve.
    expect((await engine.ask(attack)).quickText).toMatch(attackAnswer);
    expect((await engine.ask(hold)).quickText).toBe(holdAnswer);
    const said = engine.alerts.length;
    vi.advanceTimersByTime(300_000);
    expect(engine.alerts.slice(said)).toEqual([]);
    engine.stop();
  });

  it.each([
    ["en", ["what's ahead?", "is there a climb soon?"], "Road ahead unknown: I do not know the courses of MyWhoosh.",
      ["stay here or bridge?", "is the rider ahead strong?", "how strong are the riders around me?"], "No answer: I cannot see the other riders in MyWhoosh."],
    ["fr", ["qu'est-ce qui arrive ?", "il y a une montée bientôt ?"], "Route inconnue : je ne connais pas les parcours de MyWhoosh.",
      ["je reste ou je saute ?", "celui devant est-il fort ?", "les coureurs autour sont forts ?"], "Pas de réponse : je ne vois pas les autres coureurs dans MyWhoosh."],
  ] as const)("does not send the rider to Zwift for what MyWhoosh does not give (%s)", async (language, road, roadAnswer, riders, ridersAnswer) => {
    setLanguage(language);
    const engine = race();
    onScreen(reading());
    for (const question of road) expect((await engine.ask(question)).quickText).toBe(roadAnswer);
    for (const question of riders) expect((await engine.ask(question)).quickText).toBe(ridersAnswer);
    engine.stop();
  });

  it.each([
    ["en", "how far is left?", "No answer: no power reading.", [
      ["what's ahead?", "Road ahead unknown: I see no game on this computer."],
      ["how strong are the riders around me?", "No answer: I see no game on this computer, so no other riders either."],
    ]],
    ["fr", "il reste combien de kilomètres ?", "Pas de réponse : aucune mesure de puissance.", [
      ["qu'est-ce qui arrive ?", "Route inconnue : je ne vois aucun jeu sur cet ordinateur."],
      ["les coureurs autour sont forts ?", "Pas de réponse : je ne vois aucun jeu sur cet ordinateur, donc pas les autres coureurs."],
    ]],
  ] as const)("does not answer as in Zwift when no game is seen (%s)", async (language, distance, noPower, answers) => {
    setLanguage(language);
    await connect("power");
    const engine = race();
    expect((await engine.ask(distance)).quickText).toBe(noPower);
    for (let s = 0; s < 60; s++) {
      trainer.onValue("power", 210);
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(engine.game).toBeUndefined();
    for (const [question, answer] of answers) expect((await engine.ask(question)).quickText).toBe(answer);
    engine.stop();
  });

  it.each([
    ["en", "how far is left?", "No answer: no power reading."],
    ["fr", "il reste combien de kilomètres ?", "Pas de réponse : aucune mesure de puissance."],
  ] as const)("speaks of no reserve and no power to hold when no power was ever read (%s)", async (language, question, answer) => {
    setLanguage(language);
    const engine = race();
    for (let s = 0; s < 60; s++) {
      onScreen(reading({ powerW: undefined }));
      vi.advanceTimersByTime(1000);
    }
    expect(await engine.ask(question)).toMatchObject({ refused: true, quickText: answer });
    engine.stop();
  });

  it("gives the coach the cadence of the game when the trainer sends none, and never over the trainer's", async () => {
    await connect("power");
    const engine = race();
    const cadence = () => engine.readings.get("cadence", Date.now()).value;
    trainer.onValue("power", 240);
    onScreen(reading({ powerW: 236, cadence: 88 }));
    expect(cadence()).toBe(88);
    // The game's power is not read, its cadence is.
    vi.advanceTimersByTime(6000);
    onScreen(reading({ powerW: undefined, cadence: 91 }));
    expect(cadence()).toBe(91);
    // A trainer that sends a cadence, not paired with the game for it.
    trainer.onValue("cadence", 85);
    onScreen(reading({ powerW: 236, cadence: 0 }));
    expect(cadence()).toBe(85);
    engine.stop();
  });

  it("does not take the 0 of a game without a cadence sensor for a cadence", () => {
    const engine = race();
    const cadence = () => engine.readings.get("cadence", Date.now());
    onScreen(reading({ powerW: 224, cadence: 0 }));
    expect(cadence().status).toBe("missing");
    // A game that has one: 0 is the rider who stopped pedalling.
    onScreen(reading({ powerW: 224, cadence: 88 }));
    onScreen(reading({ powerW: 0, cadence: 0 }));
    expect(cadence().value).toBe(0);
    engine.stop();
  });
});
