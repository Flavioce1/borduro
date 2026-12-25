import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseRouteLog, progressOfRide, rideOnLog, rideStartFromFileName, routeOfRide } from "../src/race/routeLog";

// A made-up log in the game's format (route names and numbers invented).
const LOG = [
  "[21:50:00] Log Time: 21:50:00 2026-03-14",
  "[21:50:01] INFO LEVEL: Game version 1.0",
  "[21:55:10] INFO LEVEL: [Route] Setting Route:   Test Loop",
  "[21:55:10] INFO LEVEL: [Route] RouteComputer route-set routeHash=1234 worldId=1 route=  Test Loop",
  "[21:55:10] INFO LEVEL: [Route] Route stats: 1000000.00cm long with 100000.00cm leadin and 15000.00cm ascent",
  "[21:55:11] INFO LEVEL: [Route] Route stats: 1000000.00cm long with 45000.00cm leadin and 15000.00cm ascent",
  "[23:58:00] INFO LEVEL: [Route] Setting Route:   Hill Out",
  "[23:58:00] INFO LEVEL: [Route] Route stats: 2500000.00cm long with 0.00cm leadin, 40000.00cm ascent",
  "[00:30:00] INFO LEVEL: still riding",
].join("\n");

describe("parseRouteLog", () => {
  it("reads the routes set, with the event's own lead-in, and crosses midnight", () => {
    const log = parseRouteLog(LOG);
    if (!log) throw new Error("no log");
    expect(log.events).toHaveLength(2);
    const [loop, hill] = log.events;
    expect(loop).toMatchObject({ name: "Test Loop", worldId: 1, routeHash: 1234, routeM: 10_000, leadinM: 450, ascentM: 150 });
    expect(loop?.atMs).toBe(new Date(2026, 2, 14, 21, 55, 10).getTime());
    expect(hill).toMatchObject({ name: "Hill Out", routeM: 25_000, leadinM: 0, ascentM: 400 });
    expect(log.startMs).toBe(new Date(2026, 2, 14, 21, 50, 0).getTime());
    expect(log.endMs).toBe(new Date(2026, 2, 15, 0, 30, 0).getTime());
  });

  it("takes nothing from words another rider wrote", () => {
    const chat = (words: string) => `[22:10:00] Chat: 1234 (world): ${words}`;
    const log = LOG.replace("[23:58:00]", [
      chat("[Route] Setting Route: Elsewhere"),
      chat("[Route] Route stats: 100.00cm long with 0.00cm leadin and 0.00cm ascent"),
      chat("[Route] Route complete"),
      chat('[Route] Hit checkpoint 1 out of 2 on route: "Test Loop"'),
      "[23:58:00]",
    ].join("\n"));
    expect(parseRouteLog(log)).toEqual(parseRouteLog(LOG));
  });

  it("returns nothing without the header", () => {
    expect(parseRouteLog("[10:00:00] INFO LEVEL: [Route] Setting Route: X")).toBeUndefined();
  });
});

describe("routeOfRide", () => {
  const log = parseRouteLog(LOG);
  if (!log) throw new Error("no log");
  const at = (h: number, m: number, s = 0, day = 14) => new Date(2026, 2, day, h, m, s).getTime();

  it("gives the route set at the start of the ride", () => {
    expect(routeOfRide([log], at(21, 55, 30), at(22, 40))?.name).toBe("Test Loop");
    expect(routeOfRide([log], at(23, 58, 40), at(0, 20, 0, 15))?.name).toBe("Hill Out");
  });

  it("refuses a ride that changed route on the way, or one no log covers", () => {
    expect(routeOfRide([log], at(21, 55, 30), at(23, 59, 30))).toBeUndefined();
    expect(routeOfRide([log], at(9, 0), at(10, 0))).toBeUndefined();
    expect(routeOfRide([log], at(21, 51), at(21, 54))).toBeUndefined();
  });
});

describe("rideStartFromFileName", () => {
  it("reads the local start time from the activity file name", () => {
    expect(rideStartFromFileName("2026-03-14-21-55-30.fit")).toBe(new Date(2026, 2, 14, 21, 55, 30).getTime());
    expect(rideStartFromFileName("inProgressActivity.fit")).toBeUndefined();
  });

  it("keeps the route progress of the ride's route only, up to the next route set", () => {
    const log = parseRouteLog(
      [
        "[10:00:00] Log Time: 10:00:00 2026-03-14",
        "[10:00:05] INFO LEVEL: [Route] RouteComputer route-set routeHash=1 worldId=1 route=  Test Loop",
        "[10:00:05] INFO LEVEL: [Route] Route stats: 1000000.00cm long with 100000.00cm leadin and 15000.00cm ascent",
        '[10:05:00] [Route] Hit checkpoint 1 out of 20 on route: "  Test Loop"',
        '[10:06:00] [Route] Hit checkpoint 1 out of 9 on route: "  Other"',
        "[10:30:00] INFO LEVEL: [Route] Route complete (checkpoints hit: 1.00%)",
        "[10:40:00] INFO LEVEL: [Route] RouteComputer route-set routeHash=2 worldId=1 route=  Hill Out",
        "[10:40:00] INFO LEVEL: [Route] Route stats: 500000.00cm long with 0.00cm leadin and 15000.00cm ascent",
        "[10:50:00] INFO LEVEL: [Route] Route complete (checkpoints hit: 1.00%)",
      ].join("\n"),
    );
    if (!log) throw new Error("no log");
    const start = new Date(2026, 2, 14, 10, 0, 30).getTime();
    const route = routeOfRide([log], start, start + 20 * 60_000);
    expect(route?.name).toBe("Test Loop");
    const progress = progressOfRide(log, route as NonNullable<typeof route>, start, start + 3_600_000);
    expect(progress.map((p) => [p.kind, p.k])).toEqual([
      ["checkpoint", 1],
      ["complete", undefined],
    ]);
  });

  it.each([
    ["once for both", []],
    ["again for the second", [
      "[10:45:00] INFO LEVEL: [Route] RouteComputer route-set routeHash=1 worldId=1 route=  Test Loop",
      "[10:45:00] INFO LEVEL: [Route] Route stats: 1000000.00cm long with 100000.00cm leadin and 15000.00cm ascent",
    ]],
  ])("keeps two rides on the same route apart, the route set %s", (_, setAgain) => {
    const log = parseRouteLog(
      [
        "[10:00:00] Log Time: 10:00:00 2026-03-14",
        "[10:00:05] INFO LEVEL: [Route] RouteComputer route-set routeHash=1 worldId=1 route=  Test Loop",
        "[10:00:05] INFO LEVEL: [Route] Route stats: 1000000.00cm long with 100000.00cm leadin and 15000.00cm ascent",
        '[10:05:00] [Route] Hit checkpoint 1 out of 20 on route: "  Test Loop"',
        "[10:30:00] INFO LEVEL: [Route] Route complete (checkpoints hit: 1.00%)",
        ...setAgain,
        '[10:50:00] [Route] Hit checkpoint 1 out of 20 on route: "  Test Loop"',
        "[11:15:00] INFO LEVEL: [Route] Route complete (checkpoints hit: 1.00%)",
        "[11:20:00] INFO LEVEL: still riding",
      ].join("\n"),
    );
    if (!log) throw new Error("no log");
    const at = (h: number, m: number, s = 0) => new Date(2026, 2, 14, h, m, s).getTime();
    const minutes = (startMs: number, endMs: number) => rideOnLog([log], startMs, endMs)?.progress.map((p) => (p.atMs - at(10, 0)) / 60_000);
    expect(minutes(at(10, 0, 20), at(10, 35))).toEqual([5, 30]);
    expect(minutes(at(10, 44, 40), at(11, 20))).toEqual([50, 75]);
  });
});

describe("parseRouteLog on DST days (Europe/Paris)", () => {
  beforeEach(() => {
    vi.stubEnv("TZ", "Europe/Paris");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const makeLog = (date: string) =>
    [
      `[09:55:00] Log Time: 09:55:00 ${date}`,
      "[10:00:00] INFO LEVEL: [Route] RouteComputer route-set routeHash=1 worldId=1 route=  Test Loop",
      "[10:00:00] INFO LEVEL: [Route] Route stats: 1000000.00cm long with 0.00cm leadin and 15000.00cm ascent",
      "[10:40:00] INFO LEVEL: [Route] Route complete (checkpoints hit: 1.00%)",
    ].join("\n");

  const cases = [
    { label: "spring forward (2026-03-29)", date: "2026-03-29", y: 2026, m: 2, d: 29 },
    { label: "autumn fall-back (2026-10-25)", date: "2026-10-25", y: 2026, m: 9, d: 25 },
    { label: "ordinary day (2026-06-15)", date: "2026-06-15", y: 2026, m: 5, d: 15 },
  ];

  for (const { label, date, y, m, d } of cases) {
    it(`dates events and matches rides after 02:00 on ${label}`, () => {
      const log = parseRouteLog(makeLog(date));
      if (!log) throw new Error("no log");
      expect(log.startMs).toBe(new Date(y, m, d, 9, 55, 0).getTime());
      expect(log.events[0]?.atMs).toBe(new Date(y, m, d, 10, 0, 0).getTime());
      expect(log.endMs).toBe(new Date(y, m, d, 10, 40, 0).getTime());

      const startMs = rideStartFromFileName(`${date}-10-00-20.fit`);
      if (startMs === undefined) throw new Error("no start");
      expect(routeOfRide([log], startMs, startMs + 30 * 60_000)?.name).toBe("Test Loop");
    });
  }

  it("crosses midnight into spring forward and autumn fall-back days", () => {
    const overnight = (prevDate: string) =>
      [
        `[23:55:00] Log Time: 23:55:00 ${prevDate}`,
        "[10:00:00] INFO LEVEL: [Route] RouteComputer route-set routeHash=1 worldId=1 route=  Test Loop",
        "[10:00:00] INFO LEVEL: [Route] Route stats: 1000000.00cm long with 0.00cm leadin and 15000.00cm ascent",
      ].join("\n");

    const spring = parseRouteLog(overnight("2026-03-28"));
    expect(spring?.startMs).toBe(new Date(2026, 2, 28, 23, 55, 0).getTime());
    expect(spring?.events[0]?.atMs).toBe(new Date(2026, 2, 29, 10, 0, 0).getTime());

    const autumn = parseRouteLog(overnight("2026-10-24"));
    expect(autumn?.startMs).toBe(new Date(2026, 9, 24, 23, 55, 0).getTime());
    expect(autumn?.events[0]?.atMs).toBe(new Date(2026, 9, 25, 10, 0, 0).getTime());
  });
});
