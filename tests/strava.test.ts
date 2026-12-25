import fs from "node:fs";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeProfile } from "../app/main/history";
import { setLanguage } from "../app/shared/i18n";
import { connectStrava, refreshIfNeeded, revokeAccess, type StravaAccount } from "../app/main/stravaAuth";
import { StravaStore } from "../app/main/stravaStore";
import { nearRateLimit, syncStrava } from "../app/main/stravaSync";
import { powerCurve } from "../src/engine/powerCurve";
import { curveFromStreams, parseActivity, stravaRideStats, summaryFromStreams, weekSummary, withoutLocalDuplicates, type StravaRide } from "../src/strava/activities";

afterEach(() => setLanguage("en"));

/** A fake strava.com: OAuth endpoints, the athlete, the activity list and the power streams. */
async function fakeStrava(options: { rateUsage?: string; streamStatus?: Record<string, number> } = {}) {
  const calls: string[] = [];
  const revoked: (string | null)[] = [];
  const tokenForms: URLSearchParams[] = [];
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  const activities = [
    { id: 3, sport_type: "VirtualRide", name: "Zwift race", start_date: iso(now - 86_400_000), start_date_local: "2026-12-05T18:00:00Z", distance: 30_000, moving_time: 3_600, device_watts: true, average_watts: 240 },
    { id: 2, sport_type: "Run", name: "Run", start_date: iso(now - 2 * 86_400_000), start_date_local: "2026-12-04T08:00:00Z", distance: 10_000, moving_time: 3_000 },
    { id: 1, sport_type: "Ride", name: "Commute", start_date: iso(now - 3 * 86_400_000), start_date_local: "2026-12-03T08:00:00Z", distance: 12_000, moving_time: 1_800, device_watts: false, average_watts: 150 },
    { id: 4, sport_type: "Ride", name: "Old hills", start_date: iso(now - 20 * 86_400_000), start_date_local: "2026-11-16T09:00:00Z", distance: 60_000, moving_time: 7_200, device_watts: true },
  ];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    calls.push(url.pathname);
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/oauth/token" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const form = new URLSearchParams(raw);
        tokenForms.push(form);
        if (form.get("client_secret") !== "s3cret") return json(401, { message: "Authorization Error" });
        json(200, { access_token: `access-${tokenForms.length}`, refresh_token: `refresh-${tokenForms.length}`, expires_at: Math.floor(Date.now() / 1000) + 21_600 });
      });
      return;
    }
    if (url.pathname === "/oauth/deauthorize" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const token = new URLSearchParams(raw).get("access_token");
        if (token === "expired") return json(401, {});
        revoked.push(token);
        json(200, { access_token: token });
      });
      return;
    }
    if (req.headers.authorization?.startsWith("Bearer access-") !== true) return json(401, {});
    const limits: Record<string, string> = options.rateUsage ? { "x-readratelimit-usage": options.rateUsage, "x-readratelimit-limit": "100,1000" } : {};
    if (url.pathname === "/api/v3/athlete") return json(200, { firstname: "Ada", lastname: "Rider", weight: 68.4 });
    if (url.pathname === "/api/v3/athlete/activities") return json(200, url.searchParams.get("page") === "1" ? activities : [], limits);
    const streams = url.pathname.match(/^\/api\/v3\/activities\/(\d+)\/streams$/);
    if (streams) {
      const refusal = options.streamStatus?.[streams[1] as string];
      if (refusal) return json(refusal, {});
      const watts = streams[1] === "3" ? 300 : 250;
      const time = Array.from({ length: 1300 }, (_, i) => i);
      return json(200, { time: { data: time }, watts: { data: time.map(() => watts) } }, limits);
    }
    json(404, {});
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const web = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { web, api: `${web}/api/v3`, calls, tokenForms, revoked, close: () => server.close() };
}

/** Plays the browser: checks the authorization page and comes back to Borduro with a code. */
function browser(answer: { scope?: string; error?: string; state?: string } = {}) {
  let seen: URL | undefined;
  const open = async (url: string) => {
    seen = new URL(url);
    const back = new URL(seen.searchParams.get("redirect_uri") as string);
    back.searchParams.set("state", answer.state ?? (seen.searchParams.get("state") as string));
    if (answer.error) back.searchParams.set("error", answer.error);
    else {
      back.searchParams.set("code", "the-code");
      back.searchParams.set("scope", answer.scope ?? "read,activity:read_all,profile:read_all");
    }
    void fetch(back).catch(() => undefined);
  };
  return { open, seen: () => seen };
}

const account = (expiresAt = Math.floor(Date.now() / 1000) + 3600): StravaAccount => ({
  clientId: "123",
  clientSecret: "s3cret",
  scope: "read,activity:read_all",
  accessToken: "access-0",
  refreshToken: "refresh-0",
  expiresAt,
});

describe("Strava activities", () => {
  it("keeps rides only, and power only when measured by a power meter", () => {
    expect(parseActivity({ id: 1, sport_type: "Run", start_date: "2026-12-01T08:00:00Z" })).toBeUndefined();
    const estimated = parseActivity({ id: 2, sport_type: "Ride", start_date: "2026-12-01T08:00:00Z", device_watts: false, average_watts: 180 });
    expect(estimated).toMatchObject({ measuredPower: false, complete: true });
    expect(estimated?.avgPowerW).toBeUndefined();
    const zwift = parseActivity({ id: 3, type: "VirtualRide", start_date: "2026-12-01T08:00:00Z", start_date_local: "2026-12-01T09:00:00Z", device_watts: true, average_watts: 251.4, distance: 30_050 });
    expect(zwift).toMatchObject({ id: "3", virtual: true, measuredPower: true, complete: false, avgPowerW: 251, distanceKm: 30.1 });
    expect(zwift?.startLocalMs).toBe(Date.parse("2026-12-01T09:00:00Z"));
  });

  it("turns power streams into a power curve, missing values counting as 0 W", () => {
    const time = Array.from({ length: 70 }, (_, i) => i);
    const curve = curveFromStreams({ time: { data: time }, watts: { data: time.map((i) => (i < 60 ? 300 : null)) } });
    expect(curve).toEqual([{ windowS: 5, watts: 300 }, { windowS: 60, watts: 300 }]);
    expect(curveFromStreams({ time: { data: [0, 1] } })).toEqual([]);
  });

  it("keeps the normalized power of a ride long enough to have one", () => {
    const time = Array.from({ length: 600 }, (_, i) => i);
    expect(summaryFromStreams({ time: { data: time }, watts: { data: time.map(() => 240) } }).npW).toBe(240);
    // An hour's stop in the middle: the stream has no point for it.
    expect(summaryFromStreams({ time: { data: time.map((t, i) => (i < time.length / 2 ? t : t + 3600)) }, watts: { data: time.map(() => 240) } }).npW).toBe(240);
    expect(summaryFromStreams({ time: { data: [0, 1] }, watts: { data: [200, 200] } }).npW).toBeUndefined();
  });

  it("gives the coach's history only measured power", () => {
    const base = parseActivity({ id: 9, type: "Ride", start_date: "2026-12-01T08:00:00Z", distance: 40_000, moving_time: 5400, average_watts: 180, average_heartrate: 141 })!;
    expect(stravaRideStats(base)).toEqual({ startMs: Date.parse("2026-12-01T08:00:00Z"), durationS: 5400, distanceKm: 40, avgHr: 141, curve: [] });
    expect(stravaRideStats({ ...base, measuredPower: true, avgPowerW: 180, npW: 195 })).toMatchObject({ avgPowerW: 180, npW: 195 });
  });

  it("does not count a Zwift ride twice when it is both a FIT file and a Strava activity", () => {
    const at = (iso: string) => ({ startLocalMs: Date.parse(iso) });
    const rides = [at("2026-12-05T18:00:00Z"), at("2026-12-05T18:20:00Z"), at("2026-12-01T08:00:00Z")];
    expect(withoutLocalDuplicates(rides, [Date.parse("2026-12-05T18:04:00Z")])).toEqual(rides.slice(1));
  });

  it("sums the last 7 days", () => {
    const now = Date.parse("2026-12-06T12:00:00Z");
    const ride = (days: number, km: number, min: number) => ({ startMs: now - days * 86_400_000, distanceKm: km, movingMin: min }) as StravaRide;
    expect(weekSummary([ride(1, 30, 60), ride(6, 20.5, 45), ride(8, 100, 200)], now)).toEqual({ weekKm: 50.5, weekHours: 1.8 });
  });

  it("detects when the 15-minute or daily limit is close", () => {
    expect(nearRateLimit("10,200", "100,1000")).toBe(false);
    expect(nearRateLimit("97,200", "100,1000")).toBe(true);
    expect(nearRateLimit("10,998", "100,1000")).toBe(true);
    expect(nearRateLimit(null, "100,1000")).toBe(false);
  });
});

describe("Strava sign-in", () => {
  it("signs in through the browser and reads the rider's name and weight", async () => {
    const strava = await fakeStrava();
    try {
      const nav = browser();
      const result = await connectStrava({ clientId: " 123 ", clientSecret: "s3cret", open: nav.open, web: strava.web });
      const page = nav.seen() as URL;
      expect(page.pathname).toBe("/oauth/authorize");
      expect(page.searchParams.get("client_id")).toBe("123");
      expect(page.searchParams.get("scope")).toBe("read,activity:read_all,profile:read_all");
      expect(page.searchParams.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
      expect(strava.tokenForms[0]?.get("grant_type")).toBe("authorization_code");
      expect(strava.tokenForms[0]?.get("code")).toBe("the-code");
      expect(result).toMatchObject({ clientId: "123", accessToken: "access-1", refreshToken: "refresh-1", athleteName: "Ada Rider", weightKg: 68.4 });
    } finally {
      strava.close();
    }
  });

  it("explains a refusal, a missing activity permission and a wrong secret", async () => {
    const strava = await fakeStrava();
    try {
      const base = { clientId: "123", clientSecret: "s3cret", web: strava.web };
      await expect(connectStrava({ ...base, open: browser({ error: "access_denied" }).open })).rejects.toThrow(/not granted/);
      await expect(connectStrava({ ...base, open: browser({ scope: "read" }).open })).rejects.toThrow(/activities/);
      await expect(connectStrava({ ...base, clientSecret: "wrong", open: browser().open })).rejects.toThrow(/client ID or secret/);
      await expect(connectStrava({ ...base, clientId: "abc", open: browser().open })).rejects.toThrow(/client ID/);
    } finally {
      strava.close();
    }
  });

  it("speaks the rider's language in the browser and when the browser does not open", async () => {
    const strava = await fakeStrava();
    const base = { clientId: "123", clientSecret: "s3cret", web: strava.web };
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    setLanguage("fr");
    try {
      let page: Promise<string> | undefined;
      const open = (url: string) => {
        const query = new URL(url).searchParams;
        page = fetch(`${query.get("redirect_uri")}?state=${query.get("state")}&error=access_denied`).then((res) => res.text());
      };
      await expect(connectStrava({ ...base, open })).rejects.toThrow("Accès Strava refusé.");
      expect(await page).toContain('<html lang="fr">');
      expect(await page).toContain("Tu peux fermer cet onglet.");
      await expect(connectStrava({ ...base, open: () => Promise.reject(new Error("No application found")) })).rejects.toThrow(/^La page de connexion de Strava/);
      expect(logged).toHaveBeenCalledOnce();
    } finally {
      logged.mockRestore();
      strava.close();
    }
  });

  it("answers a request that is not an address, and keeps waiting", async () => {
    const strava = await fakeStrava();
    try {
      let answer = "";
      const open = async (url: string) => {
        const { port } = new URL(new URL(url).searchParams.get("redirect_uri")!);
        const socket = net.connect(Number(port), "127.0.0.1");
        socket.end("GET // HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n");
        for await (const chunk of socket) answer += String(chunk);
        await browser().open(url);
      };
      await expect(connectStrava({ clientId: "123", clientSecret: "s3cret", open, web: strava.web })).resolves.toMatchObject({ accessToken: "access-1" });
      expect(answer).toMatch(/^HTTP\/1\.1 404/);
    } finally {
      strava.close();
    }
  });

  it("ignores a callback with another state, then accepts the right one", async () => {
    const strava = await fakeStrava();
    try {
      const forged = browser({ state: "forged" });
      const open = async (url: string) => {
        await forged.open(url);
        await new Promise((r) => setTimeout(r, 50));
        await browser().open(url);
      };
      await expect(connectStrava({ clientId: "123", clientSecret: "s3cret", open, web: strava.web })).resolves.toMatchObject({ accessToken: "access-1" });
    } finally {
      strava.close();
    }
  });

  it("refreshes the tokens only when they are about to expire", async () => {
    const strava = await fakeStrava();
    try {
      const fresh = account();
      expect(await refreshIfNeeded(fresh, Date.now(), strava.web)).toBe(fresh);
      const expired = await refreshIfNeeded(account(Math.floor(Date.now() / 1000) + 60), Date.now(), strava.web);
      expect(strava.tokenForms[0]?.get("grant_type")).toBe("refresh_token");
      expect(strava.tokenForms[0]?.get("refresh_token")).toBe("refresh-0");
      expect(expired).toMatchObject({ accessToken: "access-1", refreshToken: "refresh-1", clientId: "123" });
    } finally {
      strava.close();
    }
  });
});

describe("disconnecting Strava", () => {
  it("revokes the access, with a new token when the old one has expired", async () => {
    const strava = await fakeStrava();
    try {
      expect(await revokeAccess(account(), strava.web)).toBe(true);
      expect(await revokeAccess({ ...account(0), accessToken: "expired" }, strava.web)).toBe(true);
      expect(strava.revoked).toEqual(["access-0", "access-1"]);
    } finally {
      strava.close();
    }
  });

  it("says when Strava did not confirm", async () => {
    const strava = await fakeStrava();
    try {
      expect(await revokeAccess({ ...account(), accessToken: "expired" }, strava.web)).toBe(false);
      expect(await revokeAccess({ ...account(0), clientSecret: "wrong" }, strava.web)).toBe(false);
    } finally {
      strava.close();
    }
    expect(await revokeAccess(account(), "http://127.0.0.1:1")).toBe(false);
  });
});

describe("Strava sync", () => {
  it("reads rides once, the power of measured rides only, and resumes without reading them again", async () => {
    const strava = await fakeStrava();
    try {
      let saved: StravaRide[] = [];
      const progress: string[] = [];
      const run = () =>
        syncStrava({
          account: account(),
          rides: saved,
          sinceDays: 90,
          onAccount: () => undefined,
          onRides: (rides) => (saved = rides),
          onProgress: (done, total) => progress.push(`${done}/${total}`),
          web: strava.web,
        });
      const first = await run();
      expect(first).toMatchObject({ ok: true, rides: 3, added: 2, pending: 0, rateLimited: false });
      expect(saved.map((r) => r.id)).toEqual(["3", "1", "4"]);
      expect(saved.find((r) => r.id === "3")?.curve.find((p) => p.windowS === 1200)?.watts).toBe(300);
      expect(saved.find((r) => r.id === "1")?.curve).toEqual([]);
      expect(progress).toEqual(["0/2", "1/2", "2/2"]);

      strava.calls.length = 0;
      const second = await run();
      expect(second).toMatchObject({ ok: true, added: 0 });
      expect(strava.calls.filter((c) => c.endsWith("/streams"))).toEqual([]);
    } finally {
      strava.close();
    }
  });

  it("goes on with the older rides when one cannot be read", async () => {
    for (const [status, pending] of [[404, 0], [500, 1]] as const) {
      const strava = await fakeStrava({ streamStatus: { "3": status } });
      try {
        let saved: StravaRide[] = [];
        const result = await syncStrava({ account: account(), rides: [], sinceDays: 90, onAccount: () => undefined, onRides: (rides) => (saved = rides), web: strava.web });
        expect(result).toMatchObject({ ok: true, added: 1, pending, rateLimited: false });
        expect(result.message).toMatch(/except 1 ride/);
        expect(saved.find((r) => r.id === "4")?.curve.length).toBeGreaterThan(0);
        // A ride without streams is not asked for again; one refused for another reason is.
        expect(saved.find((r) => r.id === "3")?.complete).toBe(status === 404);
      } finally {
        strava.close();
      }
    }
  });

  it("stops near Strava's rate limit, keeps what it read and says to come back later", async () => {
    const strava = await fakeStrava({ rateUsage: "98,120" });
    try {
      let saved: StravaRide[] = [];
      const result = await syncStrava({
        account: account(),
        rides: [],
        sinceDays: 90,
        onAccount: () => undefined,
        onRides: (rides) => (saved = rides),
        web: strava.web,
      });
      expect(result).toMatchObject({ ok: true, rateLimited: true, added: 0, pending: 2 });
      expect(result.message).toMatch(/15 minutes/);
      expect(saved).toHaveLength(3);
    } finally {
      strava.close();
    }
  });

  it("saves refreshed tokens and reports revoked access", async () => {
    const strava = await fakeStrava();
    try {
      const refreshed: StravaAccount[] = [];
      await syncStrava({
        account: account(0),
        rides: [],
        sinceDays: 30,
        onAccount: (a) => refreshed.push(a),
        onRides: () => undefined,
        web: strava.web,
      });
      expect(refreshed[0]?.accessToken).toBe("access-1");

      const revoked = await syncStrava({
        account: { ...account(), accessToken: "revoked" },
        rides: [],
        sinceDays: 30,
        onAccount: () => undefined,
        onRides: () => undefined,
        web: strava.web,
      });
      expect(revoked).toMatchObject({ ok: false });
      expect(revoked.message).toMatch(/connect again/);
    } finally {
      strava.close();
    }
  });

  it("does not save rides or report success when aborted during a sync", async () => {
    const activity = {
      id: 3,
      sport_type: "VirtualRide",
      name: "Zwift race",
      start_date: new Date(Date.now() - 86_400_000).toISOString(),
      start_date_local: "2026-12-05T18:00:00Z",
      distance: 30_000,
      moving_time: 3_600,
      device_watts: true,
      average_watts: 240,
    };
    const gate = () => {
      let open!: () => void;
      const promise = new Promise<void>((resolve) => (open = resolve));
      return { promise, open };
    };
    const streamSeen = gate();
    const releaseStream = gate();
    const tokenSeen = gate();
    const releaseToken = gate();
    const activitiesSeen = gate();
    const releaseActivities = gate();
    let mode: "stream-401" | "token-200" | "activities-200" = "stream-401";
    const calls: string[] = [];

    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://x");
      calls.push(url.pathname);
      const send = (status: number, body: unknown) => {
        if (res.writableEnded || res.destroyed) return;
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (url.pathname === "/oauth/token") {
        tokenSeen.open();
        await releaseToken.promise;
        return send(200, { access_token: "access-new", refresh_token: "refresh-new", expires_at: Math.floor(Date.now() / 1000) + 21_600 });
      }
      if (url.pathname === "/api/v3/athlete/activities") {
        if (mode === "activities-200") {
          activitiesSeen.open();
          await releaseActivities.promise;
        }
        return send(200, [activity]);
      }
      if (url.pathname === "/api/v3/activities/3/streams") {
        streamSeen.open();
        await releaseStream.promise;
        return send(401, {});
      }
      send(404, {});
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const web = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      // 1. Aborted while a stream request is in flight and Strava responds 401 (like after deauthorize).
      mode = "stream-401";
      let saved: StravaRide[] = [];
      let writesAfterAbort = 0;
      let progressAfterAbort = 0;
      let aborted = false;
      const streamAbort = new AbortController();
      const streamRun = syncStrava({
        account: account(),
        rides: [],
        sinceDays: 30,
        signal: streamAbort.signal,
        onAccount: () => undefined,
        onRides: (rides) => {
          saved = rides;
          if (aborted) writesAfterAbort += 1;
        },
        onProgress: () => {
          if (aborted) progressAfterAbort += 1;
        },
        web,
      });
      await streamSeen.promise;
      aborted = true;
      saved = [];
      streamAbort.abort();
      releaseStream.open();
      const streamResult = await streamRun;
      expect(streamResult.ok).toBe(false);
      expect(writesAfterAbort).toBe(0);
      expect(progressAfterAbort).toBe(0);
      expect(saved).toEqual([]);

      // 2. Aborted while refreshing tokens that subsequently succeed.
      mode = "token-200";
      const refreshed: StravaAccount[] = [];
      const tokenWrites: number[] = [];
      const tokenAbort = new AbortController();
      const tokenRun = syncStrava({
        account: account(0),
        rides: [],
        sinceDays: 30,
        signal: tokenAbort.signal,
        onAccount: (a) => refreshed.push(a),
        onRides: (rides) => tokenWrites.push(rides.length),
        web,
      });
      await tokenSeen.promise;
      tokenAbort.abort();
      releaseToken.open();
      const tokenResult = await tokenRun;
      expect(tokenResult.ok).toBe(false);
      expect(refreshed).toEqual([]);
      expect(tokenWrites).toEqual([]);

      // 3. Aborted while listing activities that subsequently succeed.
      mode = "activities-200";
      const listWrites: number[] = [];
      const listProgress: string[] = [];
      const listAbort = new AbortController();
      const listRun = syncStrava({
        account: account(),
        rides: [],
        sinceDays: 30,
        signal: listAbort.signal,
        onAccount: () => undefined,
        onRides: (rides) => listWrites.push(rides.length),
        onProgress: (done, total) => listProgress.push(`${done}/${total}`),
        web,
      });
      await activitiesSeen.promise;
      listAbort.abort();
      releaseActivities.open();
      const listResult = await listRun;
      expect(listResult.ok).toBe(false);
      expect(listWrites).toEqual([]);
      expect(listProgress).toEqual([]);

      // 4. Started with an already-aborted signal: makes no HTTP requests and saves nothing.
      calls.length = 0;
      const preAborted = new AbortController();
      preAborted.abort();
      const preWrites: number[] = [];
      const preResult = await syncStrava({
        account: account(),
        rides: [],
        sinceDays: 30,
        signal: preAborted.signal,
        onAccount: () => undefined,
        onRides: (rides) => preWrites.push(rides.length),
        web,
      });
      expect(preResult.ok).toBe(false);
      expect(calls).toEqual([]);
      expect(preWrites).toEqual([]);
    } finally {
      releaseStream.open();
      releaseToken.open();
      releaseActivities.open();
      server.closeAllConnections?.();
      server.close();
    }
  });
});

describe("Strava data on disk", () => {
  const codec = {
    isAvailable: async () => true,
    encrypt: async (plain: string) => Buffer.from(plain).toString("base64"),
    decrypt: async (encoded: string) => ({ text: Buffer.from(encoded, "base64").toString(), reseal: false }),
  };

  it("encrypts the secret and tokens, and reads them back", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "borduro-strava-"));
    const file = path.join(dir, "strava.json");
    const store = await StravaStore.load(file, codec);
    store.update({ clientId: "123", clientSecret: "s3cret", account: account(), lastSyncMs: 42, rides: [] });
    await store.flush();
    const onDisk = fs.readFileSync(file, "utf8");
    expect(onDisk).not.toMatch(/s3cret|access-0|refresh-0/);
    // Windows has no POSIX permissions: the file lives in the user's own profile folder there.
    if (process.platform !== "win32") expect((fs.statSync(file).mode & 0o777).toString(8)).toBe("600");
    const read = (await StravaStore.load(file, codec)).get();
    expect(read).toMatchObject({ clientId: "123", clientSecret: "s3cret", lastSyncMs: 42 });
    expect(read.account).toMatchObject({ accessToken: "access-0", refreshToken: "refresh-0" });
  });

  it("drops the connection when the keychain cannot decrypt it (e.g. another computer)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "borduro-strava-"));
    const file = path.join(dir, "strava.json");
    const store = await StravaStore.load(file, codec);
    store.update({ clientId: "123", clientSecret: "s3cret", account: account(), rides: [] });
    await store.flush();
    const locked = { ...codec, decrypt: async () => { throw new Error("locked"); } };
    const read = (await StravaStore.load(file, locked)).get();
    expect(read.account).toBeUndefined();
    expect(read.clientId).toBe("123");
  });

  it("keeps unreadable sealed Strava secrets and account across saves until replaced or disconnected", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "borduro-strava-"));
    const file = path.join(dir, "strava.json");
    const initial = await StravaStore.load(file, codec);
    initial.update({ clientId: "123", clientSecret: "s3cret", account: account(), lastSyncMs: 10, rides: [] });
    await initial.flush();

    const locked = { ...codec, decrypt: async () => { throw new Error("denied"); } };
    const denied = await StravaStore.load(file, locked);
    expect(denied.get()).toMatchObject({ clientId: "123", clientSecret: "" });
    expect(denied.get().account).toBeUndefined();
    expect([initial.unreadable, denied.unreadable]).toEqual([false, true]);
    denied.update({ lastSyncMs: 20 });
    await denied.flush();

    const recovered = (await StravaStore.load(file, codec)).get();
    expect(recovered).toMatchObject({ clientId: "123", clientSecret: "s3cret", lastSyncMs: 20 });
    expect(recovered.account).toMatchObject({ accessToken: "access-0", refreshToken: "refresh-0" });

    const unavailable = { ...codec, isAvailable: async () => false };
    const offline = await StravaStore.load(file, unavailable);
    expect(offline.get().account).toBeUndefined();
    expect(offline.get().clientSecret).toBe("");
    offline.update({ lastSyncMs: 30 });
    await offline.flush();

    const afterOffline = (await StravaStore.load(file, codec)).get();
    expect(afterOffline).toMatchObject({ clientId: "123", clientSecret: "s3cret", lastSyncMs: 30 });
    expect(afterOffline.account).toMatchObject({ accessToken: "access-0", refreshToken: "refresh-0" });

    // Disconnect clears the unreadable account while keeping the sealed clientSecret.
    const disconnecting = await StravaStore.load(file, locked);
    disconnecting.update({ account: undefined, rides: [], lastSyncMs: undefined });
    await disconnecting.flush();
    const afterDisconnect = (await StravaStore.load(file, codec)).get();
    expect(afterDisconnect.account).toBeUndefined();
    expect(afterDisconnect.clientSecret).toBe("s3cret");

    // Reconnecting replaces both the sealed clientSecret and account.
    const reconnecting = await StravaStore.load(file, locked);
    const nextAccount = { ...account(), clientId: "456", clientSecret: "new-s3cret", accessToken: "access-new", refreshToken: "refresh-new" };
    reconnecting.update({ clientId: "456", clientSecret: "new-s3cret", account: nextAccount });
    expect(reconnecting.unreadable).toBe(false);
    await reconnecting.flush();
    const afterReconnect = (await StravaStore.load(file, codec)).get();
    expect(afterReconnect).toMatchObject({ clientId: "456", clientSecret: "new-s3cret" });
    expect(afterReconnect.account).toMatchObject({ clientId: "456", accessToken: "access-new", refreshToken: "refresh-new" });
  });
});

/** A Strava ride as stored on the computer (synthetic). */
function stravaRide(extra: Partial<StravaRide> & { id: string; startMs: number }): StravaRide {
  return {
    name: "Ride",
    startLocalMs: extra.startMs,
    distanceKm: 30,
    movingMin: 60,
    virtual: true,
    measuredPower: true,
    avgPowerW: 210,
    curve: [],
    complete: true,
    ...extra,
  };
}

describe("profile with Strava rides", () => {
  it("builds a profile from Strava alone, counting each ride once", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "borduro-empty-"));
    const effort = (watts: number) => powerCurve(Array.from({ length: 1300 }, (_, i) => (i < 300 ? watts + 60 : watts)));
    const now = Date.parse("2026-12-06T12:00:00Z");
    const profile = await computeProfile(dir, {
      windowDays: 90,
      nowMs: now,
      stravaRides: [
        stravaRide({ id: "1", startMs: now - 86_400_000, curve: effort(250), npW: 262 }),
        stravaRide({ id: "2", startMs: now - 2 * 86_400_000, measuredPower: false, avgPowerW: undefined }),
      ],
    });
    expect(profile).toMatchObject({ rides: 1, stravaRides: 1, importedRides: 0, usedAllHistory: false });
    // Both rides count in the training history; only measured power gives a load.
    expect(profile.rideStats).toHaveLength(2);
    expect(profile.rideStats[0]).toMatchObject({ durationS: 3600, distanceKm: 30, npW: 262, avgPowerW: 210 });
    expect(profile.rideStats[1]?.avgPowerW).toBeUndefined();
    expect(profile.model.cp).toBeGreaterThan(200);
    await expect(computeProfile(dir, { stravaRides: [] })).rejects.toThrow(/No rides found/);
  });
});
