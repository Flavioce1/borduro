import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { computeProfile } from "../app/main/history";
import { refreshIfNeeded, type StravaAccount } from "../app/main/stravaAuth";
import { StravaStore } from "../app/main/stravaStore";
import { syncStrava, type StravaSyncResult } from "../app/main/stravaSync";
import { buildProgress, PROGRESS_WEEKS } from "../src/history/progress";
import type { RideStats } from "../src/history/rideStats";
import { summaryFromStreams, type StravaRide } from "../src/strava/activities";
import { fitFile } from "./fixtures/fitFile";
import { forSeeds, type Random } from "./fixtures/random";

const NOW = Date.UTC(2026, 11, 20, 12);
const DAY_S = 86_400;

let root = "";
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "borduro-fuzz-history-"));
});
afterEach(() => vi.unstubAllGlobals());
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const json = <T>(value: T) => JSON.parse(JSON.stringify(value)) as T;

describe("the profile read from the rides folder", () => {
  const options = { windowDays: 90, nowMs: NOW };
  const rides = [3, 40, 120].map((daysAgo, i) => {
    const startS = NOW / 1000 - daysAgo * DAY_S;
    const points = Array.from({ length: 1300 }, (_, s) => ({ atS: startS + s, distanceM: 9 * s, power: s < 300 ? 320 + 10 * i : 200 + ((s * 7) % 60) }));
    return { name: `${new Date(startS * 1000).toISOString().slice(0, 19).replace(/[T:]/g, "-")}.fit`, bytes: fitFile(points, false) };
  });

  it("is the same with the saved efforts, without them, and with a file of them cut short", async () => {
    await forSeeds(12, async (random) => {
      const dir = path.join(root, `rides-${random.seed}`);
      fs.mkdirSync(dir);
      for (const { name, bytes } of rides) {
        if (random.chance(0.8)) fs.writeFileSync(path.join(dir, name), random.chance(0.2) ? random.damageBytes(bytes) : bytes);
      }
      const cacheFile = path.join(root, `efforts-${random.seed}.json`);
      const profile = (file?: string) => computeProfile(dir, { ...options, cacheFile: file }).then(json, (e: Error) => e.message);
      const expected = await profile();
      expect(await profile(cacheFile)).toEqual(expected);
      expect(await profile(cacheFile)).toEqual(expected);
      if (!fs.existsSync(cacheFile)) return;
      const text = fs.readFileSync(cacheFile, "utf8");
      fs.writeFileSync(cacheFile, random.pick([text.slice(0, random.int(0, text.length - 1)), "\0".repeat(text.length), "null", "[]"]));
      expect(await profile(cacheFile)).toEqual(expected);
    });
  });

  it("still counts the Strava rides when the folder cannot be read", async () => {
    // A file in place of the folder is refused on every system, like Documents when the rider did not allow it on a Mac.
    const dir = path.join(root, "not-a-folder");
    fs.writeFileSync(dir, "");
    const ride: StravaRide = {
      id: "1", name: "Hills", startLocalMs: NOW - DAY_S * 1000, startMs: NOW - DAY_S * 1000, distanceKm: 40, movingMin: 90, virtual: false, measuredPower: true, complete: true,
      curve: [{ windowS: 300, watts: 320 }, { windowS: 1200, watts: 260 }],
    };
    expect(await computeProfile(dir, { ...options, stravaRides: [ride] })).toMatchObject({ rides: 1, stravaRides: 1 });
    await expect(computeProfile(dir, options)).rejects.toThrow(`Borduro is not allowed to read ${dir}.`);
  });
});

describe("the weeks of the profile screen", () => {
  it("count every ride of the last twelve weeks once, whatever the dates and the gaps", async () => {
    await forSeeds(500, (random) => {
      const nowMs = NOW - random.int(0, 400 * DAY_S) * 1000;
      const span = random.pick([3, 60, 400, 3000]) * DAY_S;
      const rides = random.list(random.pick([3, 40]), (): RideStats => ({
        // A computer whose clock was ahead dates a ride in the future.
        startMs: nowMs - random.int(-2 * DAY_S, span) * 1000,
        durationS: random.int(60, 20_000),
        ...(random.chance(0.8) && { avgPowerW: random.int(80, 350) }),
        curve: [5, 60, 300, 1200].slice(0, random.int(0, 4)).map((windowS) => ({ windowS, watts: random.int(100, 900) })),
      }));
      const { weeks, days, records } = buildProgress(rides, 250, nowMs);
      const known = rides.filter((ride) => ride.startMs <= nowMs);
      const shown = known.filter((ride) => weeks[0] && ride.startMs >= weeks[0].startMs);
      expect(weeks.reduce((sum, week) => sum + week.rides, 0)).toBe(shown.length);
      expect(weeks.length).toBeLessThanOrEqual(PROGRESS_WEEKS);
      if (weeks.length < PROGRESS_WEEKS) expect(shown).toHaveLength(known.length);
      for (const week of weeks) expect(new Date(week.startMs).getDay()).toBe(1);
      expect(days.every((day, i) => day.endMs <= nowMs && (i === 0 || day.endMs - days[i - 1]!.endMs === DAY_S * 1000))).toBe(true);
      for (const { windowS, watts, gainW } of records ?? []) {
        expect(gainW).toBeGreaterThan(0);
        expect(watts).toBe(Math.max(...known.flatMap((ride) => ride.curve.filter((p) => p.windowS === windowS).map((p) => p.watts))));
      }
    });
  });
});

const account: StravaAccount = { clientId: "12", clientSecret: "s3cret", scope: "activity:read_all", accessToken: "access", refreshToken: "refresh", expiresAt: NOW / 1000 + 3600 };

interface Activity { id: number; sport_type: string; start_date: string; device_watts: boolean; distance: number; moving_time: number }

const activity = (id: number, startMs: number, sport = "Ride", measured = false): Activity =>
  ({ id, sport_type: sport, start_date: new Date(startMs).toISOString(), device_watts: measured, distance: 1000 * (id % 90), moving_time: 60 * (id % 200) });

const streams = (id: number) => {
  const time = Array.from({ length: 5 + (id % 60) }, (_, i) => i);
  return { time: { data: time }, watts: { data: time.map((i) => 100 + ((id * 7 + i) % 200)) } };
};

type Trouble = () => Response;

/**
 * Strava as its documentation describes it: rides after a date from the oldest to the newest, by pages of up to
 * `per_page`, a page coming short when some of its activities are left out. `trouble` answers in place of the request
 * of that number.
 */
function strava(activities: readonly Activity[], leftOut: ReadonlySet<number>, trouble?: { at: number; answer: Trouble }) {
  let requests = 0;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    init?.signal?.throwIfAborted();
    if (++requests === trouble?.at) return trouble.answer();
    const url = new URL(input);
    const id = url.pathname.match(/\/activities\/(\d+)\/streams$/)?.[1];
    if (id) return Response.json(streams(Number(id)));
    const [page, size, after] = ["page", "per_page", "after"].map((name) => Number(url.searchParams.get(name))) as [number, number, number];
    const found = activities.filter((a) => Date.parse(a.start_date) > after * 1000).sort((a, b) => a.start_date.localeCompare(b.start_date));
    return Response.json(found.slice((page - 1) * size, page * size).filter((a) => !leftOut.has(a.id)));
  });
}

async function sync(library: { rides: StravaRide[] }): Promise<StravaSyncResult> {
  return syncStrava({ account, rides: library.rides, sinceDays: 90, nowMs: NOW, onAccount: () => undefined, onRides: (rides) => (library.rides = json(rides)) });
}

describe("the rides read from Strava", () => {
  const TROUBLES: Trouble[] = [
    () => new Response("", { status: 429 }),
    () => new Response("", { status: 500 }),
    () => new Response("<!doctype html><title>Wi-Fi</title>"),
    () => {
      throw new TypeError("fetch failed");
    },
  ];

  it("are all there in the end, whatever stopped the updates before", async () => {
    await forSeeds(25, async (random: Random) => {
      const activities = Array.from({ length: random.int(0, 450) }, (_, i) =>
        activity(i + 1, NOW - random.int(1, 89 * DAY_S) * 1000, random.pick(["Ride", "VirtualRide", "Run", "Swim"]), random.chance(0.05)));
      const leftOut = new Set(activities.filter(() => random.chance(0.005)).map((a) => a.id));
      const library = { rides: [] as StravaRide[] };
      for (let i = random.int(0, 3); i > 0; i--) {
        const before = library.rides;
        strava(activities, leftOut, { at: random.int(1, 9), answer: random.pick(TROUBLES) });
        const { message } = await sync(library);
        expect(message).toMatch(/^Strava |^Unexpected answer from Strava/);
        expect(library.rides).toEqual(expect.arrayContaining(before.filter((r) => r.complete)));
      }
      strava(activities, leftOut);
      expect(await sync(library)).toMatchObject({ ok: true, pending: 0 });
      const expected = activities.filter((a) => a.sport_type.endsWith("Ride") && !leftOut.has(a.id));
      expect(library.rides.map((r) => Number(r.id)).sort((a, b) => a - b)).toEqual(expected.map((a) => a.id));
      for (const ride of library.rides) {
        expect(ride.curve).toEqual(ride.measuredPower ? json(summaryFromStreams(streams(Number(ride.id))).curve) : []);
      }
    });
  });

  it("include the latest ones when a page of the list comes short", async () => {
    const activities = Array.from({ length: 201 }, (_, i) => activity(i + 1, NOW - (201 - i) * 3600_000));
    strava(activities, new Set([5]));
    const library = { rides: [] as StravaRide[] };
    await sync(library);
    expect(library.rides).toHaveLength(200);
    expect(library.rides[0]?.id).toBe("201");
  });

  it("are missing for a reason the rider can act on: no connection, or the sign-in page of a public Wi-Fi", async () => {
    const [, , wifi, offline] = TROUBLES as [Trouble, Trouble, Trouble, Trouble];
    strava([], new Set(), { at: 1, answer: offline });
    expect(await sync({ rides: [] })).toMatchObject({ ok: false, message: "Strava could not be reached: check your Internet connection." });
    strava([], new Set(), { at: 1, answer: wifi });
    expect(await sync({ rides: [] })).toMatchObject({ ok: false, message: "Unexpected answer from Strava." });
    strava([], new Set(), { at: 1, answer: offline });
    await expect(refreshIfNeeded(account, NOW + DAY_S * 1000)).rejects.toThrow("Strava could not be reached");
  });
});

describe("the Strava file", () => {
  const keychain = {
    isAvailable: async () => true,
    encrypt: async (plain: string) => Buffer.from(plain).toString("base64"),
    decrypt: async (encoded: string) => ({ text: Buffer.from(encoded, "base64").toString(), reseal: false }),
  };

  it("gives back what was saved, and opens whatever it became", async () => {
    await forSeeds(80, async (random) => {
      const file = path.join(root, `strava-${random.seed}.json`);
      const store = await StravaStore.load(file, keychain);
      store.update({
        clientId: "12",
        clientSecret: "s3cret",
        ...(random.chance(0.8) && { account }),
        lastSyncMs: NOW,
        rides: random.list(4, () => ({
          id: String(random.int(1, 1e9)), name: random.text(10), startLocalMs: NOW, startMs: NOW, distanceKm: random.int(0, 1000) / 10, movingMin: random.int(0, 300),
          virtual: random.chance(0.5), measuredPower: true, complete: true, curve: [{ windowS: 5, watts: random.next() * 1000 }],
        })),
      });
      await store.flush();
      expect((await StravaStore.load(file, keychain)).get()).toEqual(store.get());

      const text = fs.readFileSync(file, "utf8");
      fs.writeFileSync(file, random.chance(0.5) ? JSON.stringify(random.damageValue(JSON.parse(text))) : random.damageText(text));
      const reopened = await StravaStore.load(file, keychain);
      expect(reopened.get()).toMatchObject({ clientId: expect.any(String), clientSecret: expect.any(String), rides: expect.any(Array) });
      reopened.update({ lastSyncMs: NOW + 1 });
      await reopened.flush();
      expect((await StravaStore.load(file, keychain)).get()).toEqual(reopened.get());
    });
    // Hundreds of small files: a second here, more than five on the Windows machines of the CI.
  }, 30_000);
});
