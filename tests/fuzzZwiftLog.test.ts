import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseZwiftLogRoute, rideClosed, watchZwiftLog, zwiftLogPath, type ZwiftLogRoute } from "../app/main/zwiftLog";
import { estimateFinish, finishRecord, rideCheckpoints } from "../src/race/routeFinish";
import { parseRouteLog, rideOnLog } from "../src/race/routeLog";
import { parseLogPositions, type PositionPoint } from "../src/race/zwiftOdometer";
import { forSeeds } from "./fixtures/random";
import { clockMs, DOUCE_FRANCE_LOG, DOUCE_FRANCE_RIDE, KAPPA_QUEST_LOG, samplesThrough } from "./fixtures/zwiftRouteLogs";

/** Two routes chosen one after the other, then a ride. */
const LOG = [
  "[10:14:03] INFO LEVEL: [Route] Setting Route:   Kappa Quest",
  "[10:14:03] INFO LEVEL: [Route] Route stats: 908559.937500cm long with 329580.000000cm leadin and 13980.000000cm ascent",
  "[10:14:33] INFO LEVEL: [Route] Setting Route:   Douce France",
  "[10:14:33] INFO LEVEL: [Route] Route stats: 2400443.000000cm long with 81321.703125cm leadin and 13338.891602cm ascent",
  "[10:14:40] INFO LEVEL: [GameState] ZSF_DROPIN_SCREEN -> ZSF_RIDE",
  "[10:14:50] FPS 120.00,  93588,  9493, -32124",
  "[10:14:58] FPS 118.42,  96588,  9493, -32124",
  "",
].join("\r\n");

const two = (n: number) => String(n).padStart(2, "0");

describe("a log read while the game writes it", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "borduro-log-"));
    fs.mkdirSync(path.join(dir, "Logs"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const readOnce = (text: string) => {
    const activities = path.join(dir, "Activities");
    fs.writeFileSync(zwiftLogPath(activities), text);
    return new Promise<{ route?: ZwiftLogRoute; positions: PositionPoint[]; content: string }>((resolve) => {
      const seen: { route?: ZwiftLogRoute; positions: PositionPoint[] } = { positions: [] };
      const stop = watchZwiftLog(
        activities,
        (route) => void (seen.route = route),
        (positions) => void (seen.positions = positions),
        (content) => {
          stop();
          resolve({ ...seen, content });
        },
      );
    });
  };

  it("never gives half a position, half a name or a route with the length of another", async () => {
    const places = ["93588,9493,-32124", "96588,9493,-32124"];
    const lengths: Record<string, number> = { "Kappa Quest": 12_381, "Douce France": 24_818 };
    for (let end = 0; end <= LOG.length; end += end < LOG.length - 120 ? 5 : 1) {
      const { route, positions, content } = await readOnce(LOG.slice(0, end));
      expect(LOG.startsWith(content) && /(^|\n)$/.test(content), `cut at ${end}`).toBe(true);
      expect(positions.map((p) => `${p.x},${p.y},${p.z}`), `cut at ${end}`).toEqual(places.slice(0, positions.length));
      if (route) expect([route.name, route.totalDistanceM], `cut at ${end}`).toEqual([route.name, lengths[route.name ?? ""]]);
    }
  });
});

describe("a log nobody wrote by hand", () => {
  it("dates its positions, even over several days with the game left open", async () => {
    await forSeeds(200, (r) => {
      const nowMs = new Date(2026, 11, 24, r.int(0, 23), r.int(0, 59), r.int(0, 59)).getTime();
      const times: number[] = [];
      for (let atMs = nowMs, left = r.int(1, 30); left > 0; left--) {
        times.unshift(atMs);
        atMs -= 1000 * (r.chance(0.8) ? 8 : r.int(0, 20 * 3600));
      }
      const lines = times.map((ms, i) => {
        const at = new Date(ms);
        return `[${r.pick([String, two])(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}] FPS 60.00, ${i}, 0, 0`;
      });
      expect(parseLogPositions(lines.join(r.pick(["\n", "\r\n"])), nowMs).map((p) => p.atMs)).toEqual(times);
    });
  });

  it("damaged, never throws and never gives a number that is not one", async () => {
    const startMs = clockMs(2026, 3, 14, "10:14:55");
    const samples = samplesThrough(DOUCE_FRANCE_RIDE, startMs, 2026, 3, 14).filter((_, i) => i % 10 === 0);
    const finite = (value: unknown): boolean =>
      typeof value === "number" ? Number.isFinite(value) : !value || typeof value !== "object" || Object.values(value).every(finite);
    await forSeeds(400, (r) => {
      const text = r.damageText(r.pick([LOG, DOUCE_FRANCE_LOG, KAPPA_QUEST_LOG, `${DOUCE_FRANCE_LOG}\n${LOG}`]));
      rideClosed(text);
      const route = parseZwiftLogRoute(text, startMs);
      if (route) expect(route.totalDistanceM).toBeGreaterThan(0);
      const log = parseRouteLog(text);
      const ride = log && rideOnLog([log], startMs, startMs + 3132e3);
      const read: unknown[] = [route, parseLogPositions(text, startMs), log];
      if (ride) {
        const checkpoints = rideCheckpoints(ride.progress, samples, startMs);
        const record = finishRecord(ride.route, checkpoints);
        read.push(checkpoints, record, estimateFinish(ride.route, checkpoints, record ? [record] : []));
      }
      expect(read.filter((value) => !finite(value))).toEqual([]);
    });
  });
});
