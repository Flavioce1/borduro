import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LogDigest } from "../app/main/logDigest";
import { parseZwiftLogRoute, rideClosed } from "../app/main/zwiftLog";
import { parseRouteLog } from "../src/race/routeLog";
import { parseLogPositions } from "../src/race/zwiftOdometer";
import { forSeeds, type Random } from "./fixtures/random";

const NOW_MS = new Date(2026, 11, 24, 20, 0, 0).getTime();
const two = (n: number) => String(n).padStart(2, "0");

/** Everything the app reads in a log. */
const readAll = (content: string) => ({
  route: parseZwiftLogRoute(content, NOW_MS),
  positions: parseLogPositions(content, NOW_MS),
  closed: rideClosed(content),
  log: parseRouteLog(content),
});

const WORDS = [
  "INFO LEVEL: [Route] Setting Route:   Made-up Loop",
  "INFO LEVEL: [Route] RouteComputer route-set routeHash=1 worldId=1 route=  Été à la mer",
  "INFO LEVEL: [Route] Route stats: 1000000.0cm long with 50000.0cm leadin and 10000.0cm ascent",
  'INFO LEVEL: [Route] Hit checkpoint 1 out of 9 on route: "  Made-up Loop"',
  "INFO LEVEL: [Route] Route complete (checkpoints hit: 1.00%)",
  "INFO LEVEL: [GameState] ZSF_DROPIN_SCREEN -> ZSF_RIDE",
  "INFO LEVEL: [GameState] ZSF_RIDE -> ZSF_DROPIN_SCREEN",
  "Chat: 1234 (world): [Route] Setting Route: Elsewhere 🚴",
];

/** A made-up log: mostly lines Borduro has no use for, over several days, some a little out of order. */
function madeUpLog(r: Random): string {
  let atMs = new Date(2026, 11, 22, r.int(0, 23), r.int(0, 59), r.int(0, 59)).getTime();
  const lines = r.chance(0.9) ? [`[10:00:00] Log Time: 10:00:00 2026-12-22`] : [];
  for (let left = r.int(0, 80); left > 0; left--) {
    atMs += 1000 * (r.chance(0.9) ? r.int(-5, 40) : r.int(0, 13 * 3600));
    const at = new Date(atMs);
    const time = `[${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}]`;
    const kind = r.next();
    if (kind < 0.5) lines.push(`${time} NETCLIENT:[INFO] latency ${r.int(1, 99)}`);
    else if (kind < 0.6) lines.push("no time on this line");
    else if (kind < 0.8) lines.push(`${time} FPS 60.00, ${r.int(-9999, 9999)},  9493, -32124`);
    else lines.push(`${time} ${r.pick(WORDS)}`);
  }
  return lines.map((line) => line + r.pick(["\n", "\r\n"])).join("");
}

describe("LogDigest", () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "borduro-digest-"));
    file = path.join(dir, "Log.txt");
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("tells the same as the whole log, however the game cuts its writes", async () => {
    await forSeeds(300, async (r) => {
      const bytes = Buffer.from(madeUpLog(r));
      fs.writeFileSync(file, "");
      const digest = new LogDigest(file);
      for (let written = 0; written < bytes.length; ) {
        const next = Math.min(bytes.length, written + r.int(1, 1500));
        fs.appendFileSync(file, bytes.subarray(written, next));
        written = next;
        const whole = bytes.toString("utf8", 0, bytes.lastIndexOf("\n", written - 1) + 1);
        expect(readAll(await digest.read())).toEqual(readAll(whole));
      }
    });
  });

  it("leaves out the lines nobody reads", async () => {
    const idle = Array.from({ length: 5000 }, (_, i) => `[18:${two(Math.floor(i / 100))}:00] NETCLIENT:[INFO] packet ${i}\n`);
    fs.writeFileSync(file, idle.join(""));
    expect((await new LogDigest(file).read()).split("\n")).toHaveLength(3); // First line, last line.
  });

  it("starts again when the game starts a new log, shorter or longer", async () => {
    await forSeeds(100, async (r) => {
      const digest = new LogDigest(file);
      for (let session = 0; session < 3; session++) {
        const text = madeUpLog(r);
        fs.writeFileSync(file, text);
        expect(readAll(await digest.read())).toEqual(readAll(text));
      }
    });
  });

  it("answers calls made at the same time in order, and goes on after a log that could not be read", async () => {
    const digest = new LogDigest(file);
    await expect(digest.read()).rejects.toMatchObject({ code: "ENOENT" });
    fs.writeFileSync(file, "[18:00:00] FPS 60.00, 1, 2, 3\n");
    const [first, second] = await Promise.all([digest.read(), digest.read()]);
    expect(first).toBe("[18:00:00] FPS 60.00, 1, 2, 3\n");
    expect(second).toBe(first);
  });
});
