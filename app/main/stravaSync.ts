import { parseActivity, summaryFromStreams, type StravaRide } from "../../src/strava/activities";
import { t, tn } from "../shared/i18n";
import { askStrava, refreshIfNeeded, STRAVA_WEB, stravaJson, type StravaAccount } from "./stravaAuth";

export interface StravaSyncResult {
  ok: boolean;
  /** Rides in the library after the sync. */
  rides: number;
  /** Rides whose power curve was read during this sync. */
  added: number;
  /** Rides with measured power still waiting for their curve (rate limit reached). */
  pending: number;
  rateLimited: boolean;
  message: string;
}

export interface StravaSyncOptions {
  account: StravaAccount;
  rides: readonly StravaRide[];
  /** How far back to read, in days. */
  sinceDays: number;
  /** Called with the refreshed account (new tokens) so they can be saved. */
  onAccount: (account: StravaAccount) => void;
  /** Called after each ride read, so an interrupted sync keeps what it already has. */
  onRides: (rides: StravaRide[]) => void;
  onProgress?: (done: number, total: number) => void;
  /** Cancels the sync (e.g. on disconnect); nothing is saved once aborted. */
  signal?: AbortSignal;
  nowMs?: number;
  web?: string;
  api?: string;
}

/**
 * Strava allows 100 read requests per 15 minutes and 1,000 per day for an application.
 * The sync stops a few requests short of the 15-minute limit and resumes on the next click.
 */
const RATE_MARGIN = 3;

class RateLimited extends Error {}

/** Strava refused one request; the others may still go through. */
class RequestRefused extends Error {
  constructor(readonly status: number) {
    super(t("Strava returned error {status}.", { status }));
  }
}

/** This many rides refused in a row: the trouble is on Strava's side, not with one ride. */
const MAX_REFUSED_IN_A_ROW = 3;

/** Parses "used15min,usedDay" against "limit15min,limitDay"; true when close to either limit. */
export function nearRateLimit(usage: string | null, limit: string | null, margin = RATE_MARGIN): boolean {
  if (!usage || !limit) return false;
  const used = usage.split(",").map(Number);
  const max = limit.split(",").map(Number);
  return used.some((u, i) => Number.isFinite(u) && Number.isFinite(max[i]) && u >= (max[i] as number) - margin);
}

async function getJson(url: string, token: string, signal?: AbortSignal): Promise<{ body: unknown; nearLimit: boolean }> {
  const timeout = AbortSignal.timeout(20_000);
  const res = await askStrava(url, {
    headers: { authorization: `Bearer ${token}` },
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  });
  if (res.status === 429) throw new RateLimited();
  if (res.status === 401) throw new Error(t("Strava access expired or was revoked: connect again."));
  if (!res.ok) throw new RequestRefused(res.status);
  const nearLimit =
    nearRateLimit(res.headers.get("x-readratelimit-usage"), res.headers.get("x-readratelimit-limit")) ||
    nearRateLimit(res.headers.get("x-ratelimit-usage"), res.headers.get("x-ratelimit-limit"));
  return { body: await stravaJson(res), nearLimit };
}

/**
 * Reads the rider's rides since `sinceDays` days, then the power streams of the rides measured by a power meter,
 * newest first, and turns each into a power curve. Rides already read are not requested again.
 */
export async function syncStrava(options: StravaSyncOptions): Promise<StravaSyncResult> {
  const nowMs = options.nowMs ?? Date.now();
  const web = options.web ?? STRAVA_WEB;
  const api = options.api ?? `${web}/api/v3`;
  const known = new Map(options.rides.map((r) => [r.id, r]));
  let added = 0;
  let rateLimited = false;

  const finish = (ok: boolean, message: string): StravaSyncResult => {
    const rides = [...known.values()].sort((a, b) => b.startMs - a.startMs);
    const pending = rides.filter((r) => !r.complete).length;
    return { ok, rides: rides.length, added, pending, rateLimited, message };
  };
  const cancelled = () => finish(false, t("Strava update cancelled."));
  const save = () => {
    if (options.signal?.aborted) return;
    options.onRides([...known.values()].sort((a, b) => b.startMs - a.startMs));
  };

  try {
    if (options.signal?.aborted) return cancelled();
    const account = await refreshIfNeeded(options.account, nowMs, web, undefined, options.signal);
    if (options.signal?.aborted) return cancelled();
    if (account !== options.account) options.onAccount(account);
    const token = account.accessToken;

    // 1. The list of rides (200 per request).
    const after = Math.floor((nowMs - options.sinceDays * 86_400_000) / 1000);
    for (let page = 1; page <= 20; page++) {
      const { body, nearLimit } = await getJson(`${api}/athlete/activities?after=${after}&per_page=200&page=${page}`, token, options.signal);
      if (options.signal?.aborted) return cancelled();
      const items = Array.isArray(body) ? body : [];
      for (const item of items) {
        const ride = parseActivity(item);
        if (!ride) continue;
        const previous = known.get(ride.id);
        // Keep the curve already read; refresh the summary (name, distance) in case it was edited.
        known.set(ride.id, previous ? { ...ride, curve: previous.curve, ...(previous.npW !== undefined && { npW: previous.npW }), complete: previous.complete } : ride);
      }
      if (nearLimit) throw new RateLimited();
      // A page can come short without being the last one (Strava leaves some activities out of it): only an empty one
      // ends the list. It goes from the oldest to the newest, so stopping early would miss the latest rides.
      if (items.length === 0) break;
    }
    save();

    // 2. Power streams of the rides measured by a power meter, newest first.
    const todo = [...known.values()].filter((r) => !r.complete).sort((a, b) => b.startMs - a.startMs);
    if (options.signal?.aborted) return cancelled();
    options.onProgress?.(0, todo.length);
    let skipped = 0;
    let refusedInARow = 0;
    for (const [index, ride] of todo.entries()) {
      let nearLimit = false;
      try {
        const answer = await getJson(`${api}/activities/${ride.id}/streams?keys=time,watts&key_by_type=true`, token, options.signal);
        if (options.signal?.aborted) return cancelled();
        nearLimit = answer.nearLimit;
        known.set(ride.id, { ...ride, ...summaryFromStreams(answer.body), complete: true });
        added += 1;
        refusedInARow = 0;
      } catch (e) {
        if (!(e instanceof RequestRefused)) throw e;
        // One ride must not hold back the older ones. Without streams (404) it has nothing to read; any other refusal
        // is tried again next time.
        if (e.status === 404) known.set(ride.id, { ...ride, complete: true });
        else if (++refusedInARow >= MAX_REFUSED_IN_A_ROW) throw e;
        skipped += 1;
      }
      save();
      if (options.signal?.aborted) return cancelled();
      options.onProgress?.(index + 1, todo.length);
      if (nearLimit && index + 1 < todo.length) throw new RateLimited();
    }
    return finish(true, skipped > 0
      ? tn(skipped, "Strava is up to date, except {n} ride whose power could not be read.", "Strava is up to date, except {n} rides whose power could not be read.")
      : t("Strava is up to date."));
  } catch (e) {
    if (options.signal?.aborted) return cancelled();
    save();
    if (e instanceof RateLimited) {
      rateLimited = true;
      return finish(true, t("Strava limits how many rides can be read per 15 minutes: update again later to read the rest."));
    }
    return finish(false, e instanceof Error ? e.message : String(e));
  }
}
