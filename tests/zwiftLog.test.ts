import { describe, expect, it } from "vitest";
import { parseZwiftLogRoute } from "../app/main/zwiftLog";

describe("parseZwiftLogRoute", () => {
  it("extracts the total distance (route + lead-in) and elevation gain from Log.txt", () => {
    const sampleLog = [
      "[18:17:17] INFO LEVEL: [Route] Route stats: 1000000cm long with 50000cm leadin and 10000cm ascent",
      "[18:17:20] INFO LEVEL: [Route] Route stats: 2079177.375000cm long with 133204.562500cm leadin and 22634.781250cm ascent",
    ].join("\n");

    const info = parseZwiftLogRoute(sampleLog, 1_700_000_000_000);
    expect(info).toEqual({
      totalDistanceM: 22124,
      routeDistanceM: 20792,
      leadinM: 1332,
      ascentM: 226,
      logMtimeMs: 1_700_000_000_000,
    });
  });

  it("reads the stats line written with a comma before the ascent", () => {
    const line = "[18:00:00] INFO LEVEL: [Route] Route stats: 1000000.00cm long with 50000.00cm leadin, 12000.00cm ascent";
    expect(parseZwiftLogRoute(line, 1000)).toMatchObject({ totalDistanceM: 10_500, leadinM: 500, ascentM: 120 });
  });

  it("returns undefined when there is no Route stats line", () => {
    expect(parseZwiftLogRoute("[18:00:00] INFO: startup", 1000)).toBeUndefined();
  });
});
