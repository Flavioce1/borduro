import { describe, expect, it } from "vitest";
import { parseRouteLog, rideStartFromFileName, routeOfRide } from "../src/race/routeLog";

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
});
