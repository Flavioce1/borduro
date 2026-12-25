import { afterEach, describe, expect, it } from "vitest";
import {
  ALERT_CAP_S,
  AlertMonitor,
  defaultAlertRules,
  type AlertRule,
  QUIET_AFTER_ANSWER_S,
  type AlertGate,
  type AlertInput,
  type CoachAlert,
} from "../src/coach/alerts";
import { alertTitle } from "../app/renderer/src/screens/Race";
import { setLanguage } from "../app/shared/i18n";
import type { CourseContext } from "../src/coach/ahead";
import { prepareAnswer } from "../src/coach/answer";
import type { LiveFacts } from "../src/coach/live";
import type { RiderFacts } from "../src/coach/rider";
import { DEFAULT_RIDE_PARAMS } from "../src/game/virtualSpeed";
import { buildCourse, type CourseProfile, type RouteKey } from "../src/race/course";
import { finishClock, maxPowerOnCourse } from "../src/race/timeToFinish";
import { finishAltitude, FINISH_ROUTE_M } from "./fixtures/syntheticCourse";

const model = { cp: 250, wPrime: 20_000 };
/** A made-up rider with a heart-rate history, so the cautions can trigger. */
const rider: RiderFacts = {
  cpW: 250, wPrimeKJ: 20, profileRides: 40, weekRides: 4, weekHours: 5, weekKm: 150, monthHours: 18, monthKm: 520,
  hrAtCp: 165, maxHrSeen: 190,
};
/** 10 km to go at 36 km/h: 1000 s to the finish. */
const tenKm = { remainingM: 10_000, speedKmh: 36 };

interface Situation {
  /** Reserve in percent of W′. */
  pct?: number;
  live?: Partial<LiveFacts>;
  mode?: "race" | "ride";
  fileActive?: AlertInput["fileActive"];
  language?: "en" | "fr";
  progress?: AlertInput["progress"] | null;
  speedKmh?: number;
  lastPowerW?: number;
  onScreen?: AlertInput["onScreen"];
  course?: CourseContext;
  /** Nobody rides the race any more. */
  over?: boolean;
}

const freshPower: Partial<LiveFacts> = { powerW: 260, avg30sW: 260, avg3minW: 255, avg5minW: 250, hr: 150 };
/** Power went stale: its value and averages are left out and listed as lost, as buildLiveFacts does. */
const powerLost: Partial<LiveFacts> = { hr: 150, lost: ["power"] };

/** Drives a monitor with a tick every half second, as the race engine does. */
class Ride {
  readonly monitor = new AlertMonitor();
  readonly heard: (CoachAlert & { atS: number })[] = [];
  t = 0;
  gate: AlertGate = { busy: false };

  constructor(private readonly who = rider) {}

  /** Rides `seconds` in the situation; returns the alerts said meanwhile. */
  ride(seconds: number, s: Situation = {}): (CoachAlert & { atS: number })[] {
    const said: (CoachAlert & { atS: number })[] = [];
    const end = this.t + seconds;
    for (; this.t < end; this.t += 0.5) {
      const pct = s.pct ?? 100;
      const alert = this.monitor.tick(
        {
          nowS: this.t,
          mode: s.mode ?? "race",
          language: s.language ?? "en",
          model,
          balanceJ: (pct / 100) * model.wPrime,
          live: { balancePercent: Math.round(pct), ...(s.live ?? freshPower) },
          ...(s.fileActive && { fileActive: s.fileActive }),
          rider: this.who,
          ...(s.progress !== null && { progress: s.progress ?? tenKm }),
          ...(s.speedKmh !== undefined && { speedKmh: s.speedKmh }),
          ...(s.lastPowerW !== undefined && { lastPowerW: s.lastPowerW }),
          ...(s.onScreen && { onScreen: s.onScreen }),
          ...(s.course && { course: s.course }),
          ...(s.over && { over: true }),
        },
        this.gate,
      );
      if (alert) said.push({ ...alert, atS: this.t });
    }
    this.heard.push(...said);
    return said;
  }
}

const rules = (alerts: CoachAlert[]) => alerts.map((a) => a.rule);

describe("reserve thresholds", () => {
  it("says each level once on the way down, with the power to hold to the finish", () => {
    const r = new Ride();
    expect(r.ride(60, { pct: 70 })).toEqual([]);
    const said = r.ride(5, { pct: 49 });
    expect(rules(said)).toEqual(["reserve-below-50"]);
    // 250 W + 9800 J over the 1000 s left.
    expect(said[0]?.text).toBe("Reserve under 50%. Stay under 260 W to the finish.");
    expect(rules(r.ride(200, { pct: 30 }))).toEqual([]);
    expect(rules(r.ride(5, { pct: 24 }))).toEqual(["reserve-below-25"]);
  });

  it("does not flicker around a level, and re-arms only 10 points above it", () => {
    const r = new Ride();
    r.ride(5, { pct: 49 });
    for (let i = 0; i < 10; i++) {
      expect(r.ride(30, { pct: 51 })).toEqual([]);
      expect(r.ride(30, { pct: 48 })).toEqual([]);
    }
    expect(r.ride(30, { pct: 60 })).toEqual([]);
    expect(rules(r.ride(5, { pct: 47 }))).toEqual(["reserve-below-50"]);
  });

  it("keeps quiet within the cooldown even after re-arming", () => {
    const r = new Ride();
    r.ride(5, { pct: 49 });
    r.ride(20, { pct: 65 });
    expect(r.ride(60, { pct: 45 })).toEqual([]);
    // The fall was handled quietly: no late alert once the cooldown is over.
    expect(r.ride(300, { pct: 45 })).toEqual([]);
  });

  it("says only the lowest level when the reserve falls through several at once", () => {
    const r = new Ride();
    expect(rules(r.ride(5, { pct: 8 }))).toEqual(["reserve-below-10"]);
    expect(r.ride(300, { pct: 8 })).toEqual([]);
  });

  it("says the reserve is empty past the profile, and offers CP for the next 20 minutes in a ride", () => {
    const r = new Ride();
    const said = r.ride(5, { pct: -5, mode: "ride", progress: null });
    expect(said[0]?.text).toBe("Reserve empty. 250 W max for the next 20 minutes.");
  });

  it("says nothing over the final sprint: the last 20 seconds at the speed of the moment", () => {
    const said = (pct: number, remainingM: number, speedKmh: number) => rules(new Ride().ride(5, { pct, progress: { remainingM, speedKmh: 45 }, speedKmh }));
    // 330 m at 64 km/h take 19 s, even if the last minutes went at 45.
    expect(said(45, 330, 64)).toEqual([]);
    expect(said(8, 60, 64)).toEqual([]);
    // A sprint started too early: there is still time to ease off.
    expect(said(45, 400, 64)).toEqual(["reserve-below-50"]);
    expect(said(8, 300, 45)).toEqual(["reserve-below-10"]);
    // A ride has no line to sprint to.
    expect(rules(new Ride().ride(5, { pct: 8, mode: "ride", progress: null, speedKmh: 64 }))).toEqual(["reserve-below-10"]);
  });

  it("never reads a frozen reserve: no alert while power is lost", () => {
    const r = new Ride();
    expect(rules(r.ride(4, { pct: 20, live: powerLost }))).toEqual([]);
    expect(rules(r.ride(30, { pct: 20, live: powerLost }))).toEqual(["power-lost"]);
  });
});

describe("reserve back", () => {
  it("tells the rider they can go again once the reserve is back after a hard effort", () => {
    const r = new Ride();
    expect(rules(r.ride(5, { pct: 30 }))).toEqual(["reserve-below-50"]);
    const said = r.ride(200, { pct: 61 });
    expect(rules(said)).toEqual(["reserve-back-60"]);
    expect(said[0]?.text).toBe("Reserve back to 60%: you can go again.");
  });

  it("does not tell a rider who is already attacking that they can go again", () => {
    const r = new Ride();
    const easy = { powerW: 120, avg30sW: 120, avg3minW: 200, avg5minW: 200, hr: 140 };
    expect(rules(r.ride(5, { pct: 30 }))).toEqual(["reserve-below-50"]);
    // The reserve is back, but another alert was said less than 90 s ago. The next attack starts before they are over.
    expect(r.ride(70, { pct: 75, live: easy })).toEqual([]);
    expect(r.ride(30, { pct: 65, live: { ...easy, powerW: 480 } })).toEqual([]);
    expect(rules(r.ride(5, { pct: 61, live: easy }))).toEqual(["reserve-back-60"]);
  });

  it("leaves the reserve alone once the finish line is crossed", () => {
    const r = new Ride();
    const arrived = { remainingM: 0, speedKmh: 30 };
    expect(rules(r.ride(5, { pct: 30, progress: { remainingM: 300, speedKmh: 50 } }))).toEqual(["reserve-below-50"]);
    // Emptied in the last metres, then back up while riding home: no power to hold, and nothing to go for again.
    expect(r.ride(300, { pct: 8, progress: arrived })).toEqual([]);
    expect(r.ride(600, { pct: 70, progress: arrived })).toEqual([]);
  });

  it("does not send off again a rider who stopped, until they pedal", () => {
    const r = new Ride();
    r.ride(5, { pct: 30 });
    const stopped = { powerW: 0, avg30sW: 0, avg3minW: 80, avg5minW: 150, hr: 110 };
    expect(r.ride(600, { pct: 70, live: stopped })).toEqual([]);
    expect(rules(r.ride(5, { pct: 70 }))).toEqual(["reserve-back-60"]);
  });

  it("says nothing when the reserve never dipped", () => {
    const r = new Ride();
    r.ride(5, { pct: 45 });
    expect(r.ride(200, { pct: 65 })).toEqual([]);
  });

  it("never encourages a harder effort while a warning sign is on", () => {
    const r = new Ride();
    r.ride(5, { pct: 30 });
    // Heart rate as high as at CP while riding easy: the caution is said, the "go again" never.
    const warning = { powerW: 150, avg30sW: 150, avg3minW: 150, avg5minW: 150, hr: 170 };
    const said = r.ride(300, { pct: 70, live: warning });
    expect(rules(said)).toEqual(["caution-hr-high-for-power"]);
  });
});

describe("a race nobody rides any more", () => {
  const kmToGo = (km: number) => ({ remainingM: km * 1000, speedKmh: 36 });
  const warning = { powerW: 150, avg30sW: 150, avg3minW: 150, avg5minW: 150, hr: 170 };

  it.each([
    ["past the finish line", { progress: kmToGo(0) }],
    ["given up before it", { progress: kmToGo(4.9), over: true }],
  ])("keeps to the warning signs %s", (_where, left) => {
    const r = new Ride();
    expect(rules(r.ride(10, { pct: 30, progress: kmToGo(5.1) }))).toEqual(["reserve-below-50"]);
    // Neither the kilometres that were left, nor a reserve that empties or fills, nor a trainer that falls asleep.
    expect(r.ride(200, { pct: 8, ...left })).toEqual([]);
    expect(r.ride(200, { pct: 70, ...left })).toEqual([]);
    expect(r.ride(600, { pct: 70, live: powerLost, ...left })).toEqual([]);
    expect(rules(r.ride(60, { pct: 70, live: warning, ...left }))).toEqual(["caution-hr-high-for-power"]);
  });

  it("starts the next race without the news of the last one, and says a signal still lost then", () => {
    const r = new Ride();
    r.ride(10, { pct: 30, progress: kmToGo(5.1) });
    r.ride(120, { pct: 95, progress: kmToGo(4.9), over: true });
    expect(r.ride(100, { pct: 95, progress: kmToGo(11) })).toEqual([]);
    r.ride(60, { pct: 95, live: powerLost, progress: kmToGo(10), over: true });
    expect(rules(r.ride(10, { pct: 95, live: powerLost, progress: kmToGo(11) }))).toEqual(["power-lost"]);
  });
});

describe("heart-rate caution", () => {
  const warning = { powerW: 150, avg30sW: 150, avg3minW: 150, avg5minW: 150, hr: 170 };

  it("is said once the warning sign lasted 20 seconds, with the existing caution sentence", () => {
    const r = new Ride();
    expect(r.ride(19, { live: warning })).toEqual([]);
    const said = r.ride(5, { live: warning });
    expect(said.map((a) => a.text)).toEqual(["Heart rate too high for this power, ease off and drink."]);
    expect(r.ride(600, { live: warning })).toEqual([]);
  });

  it("ignores a short spike and needs a minute without the sign to be said again", () => {
    const r = new Ride();
    r.ride(10, { live: warning });
    expect(r.ride(10)).toEqual([]);
    r.ride(25, { live: warning });
    expect(r.heard).toHaveLength(1);
    r.ride(30);
    expect(r.ride(400, { live: warning })).toEqual([]);
    r.ride(70);
    expect(rules(r.ride(25, { live: warning }))).toEqual(["caution-hr-high-for-power"]);
  });

  it("says the highest heart rate in a ride, but not in a race where a finale reaches it", () => {
    const atMax = { ...freshPower, hr: 186 };
    expect(rules(new Ride().ride(30, { live: atMax, mode: "ride", progress: null }))).toEqual(["caution-hr-near-max"]);
    expect(new Ride().ride(30, { live: atMax })).toEqual([]);
  });

  it("stays silent on a lost heart rate", () => {
    const r = new Ride();
    const said = r.ride(60, { live: { powerW: 150, avg30sW: 150, avg3minW: 150, avg5minW: 150, lost: ["hr"] } });
    expect(rules(said)).toEqual(["hr-lost"]);
  });
});

describe("a reserve level under a warning sign", () => {
  it("is said without a power: the rider was just told to ease off", () => {
    const nearMax = { mode: "ride" as const, live: { ...freshPower, hr: 186 }, progress: null };
    const r = new Ride();
    expect(r.ride(40, nearMax).map((a) => a.rule)).toEqual(["caution-hr-near-max"]);
    expect(r.ride(120, { ...nearMax, pct: 24 }).map((a) => a.text)).toEqual(["Reserve under 25%."]);
    const fr = new Ride();
    fr.ride(40, { ...nearMax, language: "fr" });
    expect(fr.ride(120, { ...nearMax, pct: 24, language: "fr" }).map((a) => a.text)).toEqual(["Réserve sous 25 %."]);
  });
});

describe("sensor lost and back", () => {
  it("says a lost signal after 5 seconds, and that it is back once it is steady again", () => {
    const r = new Ride();
    r.ride(30);
    expect(r.ride(4.5, { live: powerLost })).toEqual([]);
    const lost = r.ride(1, { live: powerLost });
    expect(lost.map((a) => a.text)).toEqual(["Power signal lost: the numbers are paused."]);
    expect(r.ride(20, { live: powerLost })).toEqual([]);
    expect(r.ride(4.5)).toEqual([]);
    expect(rules(r.ride(30))).toEqual(["power-back"]);
  });

  it("ignores a drop-out shorter than the confirmation", () => {
    const r = new Ride();
    r.ride(3, { live: powerLost });
    r.ride(10);
    r.ride(3, { live: powerLost });
    expect(r.ride(60)).toEqual([]);
  });

  it("does not say 'back' for a loss it never said, nor long after the return", () => {
    const r = new Ride();
    r.gate = { busy: true };
    r.ride(20, { live: powerLost });
    r.ride(60);
    r.gate = { busy: false };
    expect(r.ride(60)).toEqual([]);
  });

  it("does not repeat a flapping sensor within its cooldown", () => {
    const r = new Ride();
    expect(rules(r.ride(10, { live: powerLost }))).toEqual(["power-lost"]);
    expect(rules(r.ride(30))).toEqual(["power-back"]);
    expect(r.ride(10, { live: powerLost })).toEqual([]);
    r.ride(10);
    expect(r.ride(20, { live: powerLost })).toEqual([]);
  });

  it("lets a power meter sleep at a stop, and only misses it once the rider rides on without it", () => {
    const silent = { live: powerLost, lastPowerW: 0 };
    const r = new Ride();
    r.ride(30);
    // Coasting to a stop, three minutes there, then the meter wakes up with the pedals.
    expect(r.ride(40, { ...silent, speedKmh: 20 })).toEqual([]);
    expect(r.ride(180, { ...silent, speedKmh: 0 })).toEqual([]);
    expect(r.ride(60)).toEqual([]);
    // At the next stop it dies: said when it matters, on leaving.
    expect(r.ride(180, { ...silent, speedKmh: 0 })).toEqual([]);
    expect(rules(r.ride(5, { ...silent, speedKmh: 15 }))).toEqual(["power-lost"]);
  });

  it("still says a signal lost while coasting, a little later", () => {
    const r = new Ride();
    r.ride(30);
    const said = r.ride(60, { live: powerLost, lastPowerW: 0, speedKmh: 45 });
    expect(said.map((a) => [a.rule, a.atS])).toEqual([["power-lost", 75]]);
  });

  it("says at once that a game is no longer read, at a stop too: no sensor is asleep", () => {
    const r = new Ride();
    r.ride(30);
    const said = r.ride(60, { live: { lost: ["power", "hr"] }, lastPowerW: 0, speedKmh: 0, onScreen: { power: true, hr: true } });
    expect(said.map((a) => [a.rule, a.atS])).toEqual([["power-unread", 35]]);
  });

  it("says nothing of it once the finish line is crossed: the rider gets off", () => {
    const finished = { remainingM: 0, speedKmh: 30 };
    const r = new Ride();
    r.ride(30);
    expect(r.ride(20, { live: { lost: ["power", "hr"] }, progress: finished })).toEqual([]);
    expect(r.ride(60, { progress: finished })).toEqual([]);
  });
});

describe("a signal lost before the app was restarted", () => {
  const silent = { pct: 80, mode: "ride", progress: null } as const;

  it("is said to be back", () => {
    const before = new Ride();
    expect(before.ride(10, { ...silent, live: powerLost }).map((a) => a.rule)).toEqual(["power-lost"]);

    const after = new Ride();
    after.monitor.restore(JSON.parse(JSON.stringify(before.monitor.snapshot())));
    after.t = 300;
    // Still lost past the cooldown: the rider knows.
    expect(after.ride(20, { ...silent, live: powerLost })).toEqual([]);
    expect(after.ride(10, silent).map((a) => a.rule)).toEqual(["power-back"]);
  });

  it("is not made up from a damaged memory", () => {
    const after = new Ride();
    after.monitor.restore({ heard: {}, rules: { "signal-power": "nonsense" } });
    expect(after.ride(10, silent)).toEqual([]);
  });
});

describe("a second loss of the signal", () => {
  it("is said once the cooldown is over when the signal is still lost", () => {
    const r = new Ride();
    r.ride(60);
    r.ride(15, { live: powerLost });
    r.ride(35);
    const said = r.ride(300, { live: powerLost });
    expect(rules(said)).toEqual(["power-lost"]);
    // Lost at 110 s, and first announced at 65 s: said again 120 s after that.
    expect(said[0]?.atS).toBeCloseTo(185, 0);
  });
});

describe("race milestones", () => {
  afterEach(() => setLanguage("en"));
  const at = (km: number) => ({ remainingM: km * 1000, speedKmh: 36 });

  it("says 5, 2 and 1 km to go with the power to hold to the line", () => {
    const r = new Ride();
    r.ride(10, { pct: 80, progress: at(5.4) });
    const five = r.ride(1, { pct: 80, progress: at(4.95) });
    // 250 W + 16 kJ over 495 s.
    expect(five.map((a) => a.text)).toEqual(["5 km to go: you can hold 282 W to the line."]);
    expect(five.map(alertTitle)).toEqual(["5 km to go"]);
    r.ride(100, { pct: 80, progress: at(3) });
    expect(rules(r.ride(1, { pct: 80, progress: at(1.98) }))).toEqual(["to-go-2km"]);
    r.ride(100, { pct: 80, progress: at(1.4) });
    expect(rules(r.ride(1, { pct: 80, progress: at(0.99) }))).toEqual(["to-go-1km"]);
    expect(r.ride(100, { pct: 80, progress: at(0.2) })).toEqual([]);
  });

  it("skips the milestones the race started past", () => {
    const r = new Ride();
    r.ride(1, { progress: at(3) });
    expect(r.ride(100, { progress: at(2.5) })).toEqual([]);
    expect(rules(r.ride(1, { progress: at(1.9) }))).toEqual(["to-go-2km"]);
  });

  it("says them again when the race starts again from the beginning", () => {
    const r = new Ride();
    r.ride(1, { progress: at(6) });
    expect(rules(r.ride(1, { progress: at(4.95) }))).toEqual(["to-go-5km"]);
    // The finish moves by a few hundred metres: the same 5 km.
    r.ride(100, { progress: at(5.4) });
    expect(r.ride(1, { progress: at(4.95) })).toEqual([]);
    // Given up, and begun again in another ride.
    r.ride(100, { progress: at(11) });
    expect(rules(r.ride(1, { progress: at(4.95) }))).toEqual(["to-go-5km"]);
  });

  it("drops a milestone that comes too late, and says only the nearest of several", () => {
    const r = new Ride();
    r.ride(1, { progress: at(6) });
    // The distance jumps (manual correction): 5 km is long past, 2 km is the news.
    expect(rules(r.ride(1, { progress: at(1.8) }))).toEqual(["to-go-2km"]);
    const late = new Ride();
    late.ride(1, { progress: at(6) });
    late.gate = { busy: true };
    late.ride(100, { progress: at(3.5) });
    late.gate = { busy: false };
    expect(late.ride(30, { progress: at(3.4) })).toEqual([]);
  });

  it("never in a ride, never on an estimated distance", () => {
    const ride = new Ride();
    ride.ride(1, { mode: "ride", progress: at(6) });
    expect(ride.ride(10, { mode: "ride", progress: at(4.9) })).toEqual([]);
    const estimated = new Ride();
    estimated.ride(1, { progress: at(6) });
    expect(estimated.ride(10, { progress: { ...at(4.9), estimated: true } })).toEqual([]);
  });

  it("gives no power to the line without fresh power, or under a warning sign", () => {
    const r = new Ride();
    r.ride(1, { progress: at(5.2), live: powerLost });
    const said = r.ride(1, { progress: at(4.9), live: powerLost });
    expect(said.map((a) => a.text)).toEqual(["5 km to go."]);
    const warned = new Ride();
    const warning = { powerW: 150, avg30sW: 150, avg3minW: 150, avg5minW: 150, hr: 170 };
    warned.ride(1, { progress: at(5.2), live: warning });
    expect(warned.ride(1, { progress: at(4.9), live: warning }).map((a) => a.text)).toEqual(["5 km to go."]);
  });

  function rideFrom(startM: number, speedKmh: number, seconds: number, pctAt?: (remainingM: number) => number) {
    const r = new Ride();
    const mps = speedKmh / 3.6;
    let remainingM = startM;
    const end = r.t + seconds;
    for (; r.t < end && remainingM > 0; ) {
      const pct = pctAt ? pctAt(remainingM) : 80;
      r.ride(0.5, { pct, progress: { remainingM, speedKmh } });
      remainingM = Math.max(0, remainingM - mps * 0.5);
    }
    return r.heard;
  }

  it.each([35, 50, 60])("says both 2 km and 1 km to go at %i km/h", (speedKmh) => {
    const heard = rideFrom(2100, speedKmh, 220);
    expect(rules(heard)).toEqual(["to-go-2km", "to-go-1km"]);
  });

  it("says 1 km to go after a reserve alert just before it, without overlapping", () => {
    const r = new Ride();
    const speedKmh = 50;
    const mps = speedKmh / 3.6;
    let remainingM = 1100;
    // Prime the monitor above 1 km.
    r.ride(0.5, { pct: 80, progress: { remainingM, speedKmh } });
    remainingM -= mps * 0.5;
    // Reserve drops under 25% just before 1 km; 1 km follows after the minimum gap, never during speech.
    let busyUntil = -1;
    for (let i = 0; i < 80; i++) {
      r.gate = { busy: r.t < busyUntil };
      const pct = remainingM <= 1050 ? 24 : 80;
      const said = r.ride(0.5, { pct, progress: { remainingM, speedKmh } });
      if (said.some((a) => a.rule === "reserve-below-25")) busyUntil = r.t + 6;
      remainingM = Math.max(0, remainingM - mps * 0.5);
    }
    expect(rules(r.heard)).toEqual(["reserve-below-25", "to-go-1km"]);
    const [reserve, oneKm] = r.heard;
    expect(oneKm!.atS - reserve!.atS).toBeGreaterThanOrEqual(20);
  });

  it.each([35, 40])("says 1 km to go after a critical reserve alert just before it at %i km/h", (speedKmh) => {
    const heard = rideFrom(1100, speedKmh, 60, (remainingM) => (remainingM <= 1010 ? 9 : 80));
    expect(rules(heard)).toEqual(["reserve-below-10", "to-go-1km"]);
    expect(heard[1]!.atS - heard[0]!.atS).toBeGreaterThanOrEqual(20);
  });

  it.each([50, 60])("skips a stale 1 km alert after a critical reserve alert at %i km/h", (speedKmh) => {
    const heard = rideFrom(1100, speedKmh, 60, (remainingM) => (remainingM <= 1010 ? 9 : 80));
    expect(rules(heard)).toEqual(["reserve-below-10"]);
  });

  it("says 2 km to go after a reserve alert just before it at 60 km/h", () => {
    const heard = rideFrom(2100, 60, 60, (remainingM) => (remainingM <= 2010 ? 24 : 80));
    expect(rules(heard)).toEqual(["reserve-below-25", "to-go-2km"]);
    expect(heard[1]!.atS - heard[0]!.atS).toBeGreaterThanOrEqual(20);
  });

  it.each([
    ["en", "4.2 km to go: you can hold 273 W to the line.", "4.2 km to go"],
    ["fr", "Plus que 4,2 km : tu peux tenir 273 W jusqu’à la ligne.", "4,2\u00a0km à faire"],
  ] as const)("gives the distance there is by then when another alert held it back (%s)", (language, sentence, title) => {
    const r = new Ride();
    for (let remainingM = 5200; remainingM > 4000; remainingM -= 5) {
      r.ride(0.5, { pct: remainingM > 5100 ? 80 : 49, language, progress: { remainingM, speedKmh: 36 } });
    }
    // 50 % passed at 5.1 km: the milestone waits for the cap, 900 m.
    expect(rules(r.heard)).toEqual(["reserve-below-50", "to-go-5km"]);
    const late = r.heard[1] as CoachAlert;
    setLanguage(language);
    expect([late.text, alertTitle(late)]).toEqual([sentence, title]);
  });

  it("still drops 1 km to go if it would be far too late", () => {
    const r = new Ride();
    r.ride(1, { progress: at(1.2) });
    r.gate = { busy: true };
    r.ride(40, { progress: at(0.6) });
    r.gate = { busy: false };
    expect(r.ride(10, { progress: at(0.5) })).toEqual([]);
  });
});

describe("ride: above critical power", () => {
  const hard = { powerW: 300, avg30sW: 300, avg3minW: 300, avg5minW: 300, hr: 160 };

  it("says how long the rider can go on after 5 minutes over CP", () => {
    const r = new Ride();
    expect(r.ride(299, { mode: "ride", progress: null, pct: 60, live: hard })).toEqual([]);
    const said = r.ride(2, { mode: "ride", progress: null, pct: 60, live: hard });
    // 12 kJ at 50 W over CP: 240 s.
    expect(said.map((a) => a.text)).toEqual(["Above your critical power for 5 minutes: at this pace you can hold about 4 min more."]);
  });

  it("does not blame the reserve when the length of the effort is what stops the rider", () => {
    const r = new Ride();
    const live = { powerW: 252, avg30sW: 252, hr: 150 };
    const [said] = r.ride(301, { mode: "ride", progress: null, pct: 100, live });
    // 20 kJ at 2 W over CP would last 167 minutes: nobody holds critical power that long.
    const [, hours, minutes] = /about (\d+) h (\d+) min more/.exec(said!.text) ?? [];
    expect(Number(hours) * 60 + Number(minutes)).toBeLessThan(90);
    expect(said!.text).not.toMatch(/reserve/);
  });

  it("counts an effort of more than an hour in hours", () => {
    const barelyOver = { powerW: 252, avg30sW: 252, avg3minW: 252, avg5minW: 252, hr: 150 };
    const said = (language: "en" | "fr") => new Ride().ride(301, { mode: "ride", progress: null, live: barelyOver, language }).map((a) => a.text);
    expect(said("en")).toEqual(["Above your critical power for 5 minutes: at this pace you can hold about 1 h 7 min more."]);
    expect(said("fr")).toEqual(["Au-dessus de ton seuil depuis 5 min : à ce rythme, tu tiens encore environ 1 h 7 min."]);
  });

  it("gives the same time as the answer to a question, the rider's best efforts included", () => {
    const sprinter = { ...rider, best5sW: 700, best1minW: 400 };
    const live = { powerW: 500, avg30sW: 500, hr: 160 };
    const r = new Ride(sprinter);
    const said = r.ride(301, { mode: "ride", progress: null, pct: 100, live });
    const answer = prepareAnswer("how long can I hold this?", { model, balanceJ: model.wPrime, mode: "ride", rider: sprinter, power: { status: "ok", value: 500 }, avg30s: 500 });
    expect(answer.kind === "ready" && answer.quickText).toBe("About 30 s at 500 W.");
    expect(said.map((a) => a.text)).toEqual(["Above your critical power for 5 minutes: at this pace you can hold less than a minute more."]);
  });

  it("says it in French, and in hours past sixty minutes", () => {
    const over = (watts: number) =>
      new Ride().ride(301, { mode: "ride", progress: null, language: "fr", live: { powerW: watts, avg30sW: watts, hr: 160 } }).map((a) => a.text);
    const head = "Au-dessus de ton seuil depuis 5 min : à ce rythme, tu tiens encore";
    expect([700, 300, 253].map(over)).toEqual([[`${head} moins d’une minute.`], [`${head} environ 7 min.`], [`${head} environ 1 h 5 min.`]]);
  });

  it("starts over when power is lost, and never in a race", () => {
    const r = new Ride();
    r.ride(200, { mode: "ride", progress: null, pct: 60, live: hard });
    r.ride(3, { mode: "ride", progress: null, pct: 60, live: { hr: 160 } });
    expect(r.ride(200, { mode: "ride", progress: null, pct: 60, live: hard })).toEqual([]);
    expect(rules(new Ride().ride(400, { pct: 60, live: hard }))).toEqual([]);
  });
});

describe("the monitor's limits", () => {
  it("says at most one alert per 90 seconds, unless a more urgent one", () => {
    const r = new Ride();
    r.ride(1, { pct: 49, progress: { remainingM: 5200, speedKmh: 36 } });
    expect(rules(r.heard)).toEqual(["reserve-below-50"]);
    // The 5 km milestone (less urgent) waits for the cap.
    const waited = r.ride(ALERT_CAP_S, { pct: 49, progress: { remainingM: 4950, speedKmh: 36 } });
    expect(waited.map((a) => [a.rule, a.atS])).toEqual([["to-go-5km", 90]]);
  });

  it("lets a more urgent alert through after 20 seconds, never sooner", () => {
    const r = new Ride();
    r.ride(1, { pct: 49 });
    const lost = r.ride(60, { pct: 49, live: powerLost });
    expect(lost.map((a) => [a.rule, a.atS])).toEqual([["power-lost", 20]]);
  });

  it("stays silent while the coach speaks or the rider asks, and right after an answer", () => {
    const r = new Ride();
    r.gate = { busy: true };
    expect(r.ride(30, { pct: 40 })).toEqual([]);
    r.gate = { busy: false, lastAnswerS: r.t };
    expect(r.ride(QUIET_AFTER_ANSWER_S - 1, { pct: 40 })).toEqual([]);
    expect(rules(r.ride(2, { pct: 40 }))).toEqual(["reserve-below-50"]);
  });

  it("speaks the rider's language", () => {
    const r = new Ride();
    expect(r.ride(5, { pct: 49, language: "fr" }).map((a) => a.text)).toEqual(["Réserve sous 50 %. Reste sous 260 W jusqu’à l’arrivée."]);
    r.ride(200, { pct: 49, language: "fr" });
    expect(r.ride(6, { pct: 49, language: "fr", live: powerLost }).map((a) => a.text)).toEqual(["Signal de puissance perdu : les chiffres sont en pause."]);
    expect(r.ride(100, { pct: 49, language: "fr", live: powerLost, fileActive: { power: true } }).map((a) => a.text)).toEqual(["La puissance enregistrée par le jeu est revenue."]);
    const ride = new Ride();
    expect(ride.ride(5, { pct: 20, language: "fr", mode: "ride", progress: null }).map((a) => a.text)).toEqual([
      "Réserve sous 25 %. 253 W max sur les 20 prochaines minutes.",
    ]);
    const finish = new Ride();
    finish.ride(1, { pct: 80, language: "fr", progress: { remainingM: 5400, speedKmh: 36 } });
    expect(finish.ride(1, { pct: 80, language: "fr", progress: { remainingM: 4950, speedKmh: 36 } }).map((a) => a.text)).toEqual([
      "Plus que 5 km : tu peux tenir 282 W jusqu’à la ligne.",
    ]);
  });
});

describe("adding a rule", () => {
  it("takes one more rule in the list, under the same limits", () => {
    // What a new rule looks like: a check, a candidate, a handled flag.
    let said = false;
    const drink: AlertRule = {
      check: (f) => (said || f.nowS < 10 ? undefined : { id: "drink", priority: 65, cooldownS: 300, text: "Time to drink." }),
      handled: () => {
        said = true;
      },
    };
    const monitor = new AlertMonitor([...defaultAlertRules(), drink]);
    const input = (nowS: number): AlertInput => ({
      nowS, mode: "race", language: "en", model, balanceJ: model.wPrime, live: { balancePercent: 100, ...freshPower }, rider, progress: tenKm,
    });
    expect(monitor.tick(input(5), { busy: false })).toBeUndefined();
    expect(monitor.tick(input(10), { busy: true })).toBeUndefined();
    expect(monitor.tick(input(11), { busy: false })?.text).toBe("Time to drink.");
    expect(monitor.tick(input(12), { busy: false })).toBeUndefined();
  });
});

describe("the finish on a known road", () => {
  // A flat route whose last 2 km climb at 4 %: distance ÷ speed overestimates what the rider can hold to the line.
  const route: RouteKey = { name: "Hill Out", routeM: FINISH_ROUTE_M, leadinM: 0 };
  const altM: number[] = [];
  for (let d = 0; d <= FINISH_ROUTE_M; d += 20) altM.push(finishAltitude(d));
  const profile = buildCourse({ route }, [{ route, track: { fromM: 0, stepM: 20, altM } }]) as CourseProfile;
  const road = { params: { ...DEFAULT_RIDE_PARAMS, riderKg: 72 }, speedRatio: 1.1 };
  const course = (remainingM: number, p: CourseProfile = profile): CourseContext => ({ profile: p, road, positionM: FINISH_ROUTE_M - remainingM });
  const onRoad = (remainingM: number, balanceJ: number) =>
    Math.round(maxPowerOnCourse(model, balanceJ, finishClock(profile, FINISH_ROUTE_M - remainingM, FINISH_ROUTE_M, road)!));
  const at = (km: number) => ({ remainingM: km * 1000, speedKmh: 36 });

  it("gives the power to the line ridden on the profile, as a question would", () => {
    const r = new Ride();
    r.ride(10, { pct: 80, progress: at(5.4), course: course(5400) });
    const five = r.ride(1, { pct: 80, progress: at(4.95), course: course(4950) });
    const watts = onRoad(4950, 16_000);
    expect(watts).not.toBe(282);
    expect(five.map((a) => a.text)).toEqual([`5 km to go: you can hold ${watts} W to the line.`]);
  });

  it("times the reserve alert on the profile too", () => {
    const r = new Ride();
    r.ride(60, { pct: 70, course: course(10_000) });
    const said = r.ride(5, { pct: 49, course: course(10_000) });
    expect(said[0]?.text).toBe(`Reserve under 50%. Stay under ${onRoad(10_000, 9800)} W to the finish.`);
  });

  it("falls back to distance ÷ speed on a low-confidence profile", () => {
    const r = new Ride();
    const low = course(5400, { ...profile, confidence: "low" });
    r.ride(10, { pct: 80, progress: at(5.4), course: low });
    const five = r.ride(1, { pct: 80, progress: at(4.95), course: { ...low, positionM: FINISH_ROUTE_M - 4950 } });
    expect(five.map((a) => a.text)).toEqual(["5 km to go: you can hold 282 W to the line."]);
  });
});
