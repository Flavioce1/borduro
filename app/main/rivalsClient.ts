import { countryAlpha2, countryFlag } from "../../src/rivals/country";
import type { NearbyRider, RiderCategory, RivalsSnapshot, SelfGameTelemetry } from "../../src/rivals/types";
import { locale, t, tn } from "../shared/i18n";

const VALID_CATEGORIES = new Set<RiderCategory>(["A+", "A", "B", "C", "D"]);

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function asCategory(value: unknown): RiderCategory | undefined {
  if (typeof value !== "string") return undefined;
  const upper = value.trim().toUpperCase() as RiderCategory;
  return VALID_CATEGORIES.has(upper) ? upper : undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function parseSelfTelemetry(r: Record<string, unknown>): SelfGameTelemetry {
  const state = asRecord(r.state);
  const eventSubgroup = asRecord(r.eventSubgroup);

  const powerW = asNumber(state.power) ?? asNumber(r.powerW);
  const hr = asNumber(state.heartrate) ?? asNumber(state.hr) ?? asNumber(r.hr);
  const cadence = asNumber(state.cadence) ?? asNumber(r.cadence);
  const speedKmh = asNumber(state.speed) ?? asNumber(r.speedKmh);
  const distanceM = asNumber(state.eventDistance) ?? asNumber(state.distance) ?? asNumber(r.distanceM);

  const subgroupDistM = asNumber(eventSubgroup.distanceInMeters) ?? asNumber(r.eventDistanceM);
  const metric = String(r.remainingMetric ?? state.remainingMetric ?? r.remainingType ?? "").toLowerCase();
  const rawRemaining = asNumber(r.remaining) ?? asNumber(state.remaining);

  let remainingM: number | undefined;
  if (rawRemaining !== undefined && rawRemaining > 0 && (!metric || metric === "distance")) {
    remainingM = Math.round(rawRemaining);
  } else if (subgroupDistM !== undefined && subgroupDistM > 0 && distanceM !== undefined) {
    remainingM = Math.max(0, Math.round(subgroupDistM - distanceM));
  }

  const eventDistanceM =
    subgroupDistM !== undefined && subgroupDistM > 0
      ? Math.round(subgroupDistM)
      : remainingM !== undefined && distanceM !== undefined && remainingM > 0
        ? Math.round(distanceM + remainingM)
        : undefined;

  const eventName = asString(eventSubgroup.name) ?? asString(r.eventName);

  return {
    ...(powerW !== undefined && powerW >= 0 && powerW <= 2500 && { powerW: Math.round(powerW) }),
    ...(hr !== undefined && hr >= 30 && hr <= 250 && { hr: Math.round(hr) }),
    ...(cadence !== undefined && cadence >= 0 && cadence <= 220 && { cadence: Math.round(cadence) }),
    ...(speedKmh !== undefined && speedKmh >= 0 && speedKmh <= 120 && { speedKmh: Math.round(speedKmh * 10) / 10 }),
    ...(distanceM !== undefined && distanceM >= 0 && { distanceM: Math.round(distanceM) }),
    ...(remainingM !== undefined && remainingM > 0 && { remainingM }),
    ...(eventDistanceM !== undefined && eventDistanceM > 0 && { eventDistanceM }),
    ...(eventName && { eventName }),
  };
}

/**
 * Decodes the JSON response from Sauce for Zwift (/api/nearby/v1).
 * Extracts every available field for nearby riders (last name, first name, flag, nationality,
 * team, watts, W/kg, heart rate, cadence, speed, draft, FTP, category, Racing Score, session peaks)
 * plus the telemetry of the watched rider (`watching: true`).
 * Read-only, in memory only.
 */
export function parseSaucePayload(payload: unknown): { nearby: NearbyRider[]; self?: SelfGameTelemetry } {
  if (!Array.isArray(payload)) return { nearby: [] };
  const riders: NearbyRider[] = [];
  let self: SelfGameTelemetry | undefined;

  for (const item of payload) {
    if (typeof item !== "object" || item === null) continue;
    const r = item as Record<string, unknown>;
    if (r.watching === true) {
      self = parseSelfTelemetry(r);
      continue;
    }

    const rawGapS = asNumber(r.gapS);
    const rawSauceGap = asNumber(r.gap);
    const gapS = rawGapS !== undefined ? rawGapS : rawSauceGap !== undefined ? -rawSauceGap : undefined;
    if (gapS === undefined) continue;

    const state = asRecord(r.state);
    const athlete = asRecord(r.athlete);
    const stats = asRecord(r.stats);
    const powerStats = asRecord(stats.power);
    const hrStats = asRecord(stats.hr);
    const peaks = asRecord(powerStats.peaks);

    const powerW = asNumber(state.power) ?? asNumber(r.powerW);
    const hr = asNumber(state.heartrate) ?? asNumber(state.hr) ?? asNumber(r.hr);
    const cadence = asNumber(state.cadence) ?? asNumber(r.cadence);
    const speedKmh = asNumber(state.speed) ?? asNumber(r.speedKmh);
    const draftW = asNumber(state.draft) ?? asNumber(r.draftW);
    const distanceM = asNumber(state.eventDistance) ?? asNumber(state.distance) ?? asNumber(r.distanceM);
    const rawGapDist = asNumber(r.gapDistance);
    const gapDistanceM = rawGapDist !== undefined ? Math.round(-rawGapDist) : undefined;

    const weightKg = asNumber(athlete.weight);
    const wkg =
      asNumber(r.wkg) ??
      (powerW !== undefined && weightKg && weightKg > 25 ? Math.round((powerW / weightKg) * 100) / 100 : undefined);
    const ftpW = asNumber(athlete.ftp);
    const ftpWkg =
      asNumber(r.ftpWkg) ??
      (ftpW !== undefined && weightKg && weightKg > 25 ? Math.round((ftpW / weightKg) * 100) / 100 : undefined);
    const category = asCategory(athlete.zpCategory ?? athlete.category ?? r.category);
    const racingScore = asNumber(athlete.racingScore ?? r.racingScore);

    const firstName = asString(athlete.firstName) ?? asString(r.firstName);
    const lastName = asString(athlete.lastName) ?? asString(r.lastName);
    const fullFromParts = [firstName, lastName].filter(Boolean).join(" ");
    const name =
      asString(athlete.sanitizedFullname) ??
      asString(athlete.fullName) ??
      (fullFromParts || asString(r.name) || t("Rider"));
    const country = countryAlpha2(
      (athlete.countryCode ?? athlete.country ?? r.countryCode ?? r.country) as number | string | undefined,
    );
    const flag = countryFlag(country);
    const team = asString(athlete.team) ?? asString(r.team);

    const avgPowerW = asNumber(powerStats.avg);
    const avgHr = asNumber(hrStats.avg);
    const peak5sW = asNumber(asRecord(peaks["5"]).avg);
    const peak1mW = asNumber(asRecord(peaks["60"]).avg);
    const peak5mW = asNumber(asRecord(peaks["300"]).avg);

    const id = String(r.athleteId ?? r.id ?? riders.length + 1);

    riders.push({
      id,
      ...(firstName && { firstName }),
      ...(lastName && { lastName }),
      name,
      ...(country && { country }),
      ...(flag && { flag }),
      ...(team && { team }),
      gapS: Math.round(gapS * 10) / 10,
      ...(gapDistanceM !== undefined && { gapDistanceM }),
      ...(powerW !== undefined && powerW >= 0 && powerW <= 2500 && { powerW: Math.round(powerW) }),
      ...(wkg !== undefined && wkg >= 0 && wkg <= 25 && { wkg }),
      ...(hr !== undefined && hr >= 30 && hr <= 250 && { hr: Math.round(hr) }),
      ...(cadence !== undefined && cadence >= 0 && cadence <= 220 && { cadence: Math.round(cadence) }),
      ...(speedKmh !== undefined && speedKmh >= 0 && speedKmh <= 120 && { speedKmh: Math.round(speedKmh * 10) / 10 }),
      ...(draftW !== undefined && { draftW: Math.round(draftW) }),
      ...(distanceM !== undefined && distanceM >= 0 && { distanceM: Math.round(distanceM) }),
      ...(weightKg !== undefined && weightKg > 25 && weightKg < 200 && { weightKg: Math.round(weightKg * 10) / 10 }),
      ...(ftpW !== undefined && ftpW > 50 && ftpW < 800 && { ftpW: Math.round(ftpW) }),
      ...(category && { category }),
      ...(racingScore !== undefined && racingScore > 0 && { racingScore: Math.round(racingScore) }),
      ...(ftpWkg !== undefined && ftpWkg > 0 && ftpWkg <= 10 && { ftpWkg }),
      ...(avgPowerW !== undefined && avgPowerW >= 0 && { avgPowerW: Math.round(avgPowerW) }),
      ...(avgHr !== undefined && avgHr >= 30 && { avgHr: Math.round(avgHr) }),
      ...(peak5sW !== undefined && peak5sW > 0 && { peak5sW: Math.round(peak5sW) }),
      ...(peak1mW !== undefined && peak1mW > 0 && { peak1mW: Math.round(peak1mW) }),
      ...(peak5mW !== undefined && peak5mW > 0 && { peak5mW: Math.round(peak5mW) }),
    });
  }

  return { nearby: riders, ...(self && { self }) };
}

export function parseSauceNearby(payload: unknown): NearbyRider[] {
  return parseSaucePayload(payload).nearby;
}

export async function checkSauceServer(baseUrl: string): Promise<{ ok: boolean; count?: number; message: string }> {
  const clean = baseUrl.replace(/\/+$/, "");
  try {
    const res = await fetch(`${clean}/api/nearby/v1`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return { ok: false, message: t("Sauce returned error {status}.", { status: res.status }) };
    const data: unknown = await res.json();
    const { nearby, self } = parseSaucePayload(data);
    const count = nearby.length;
    const message = self?.remainingM
      ? tn(count, "Sauce connected ({n} nearby rider · {km} km to go).", "Sauce connected ({n} nearby riders · {km} km to go).", {
          km: (self.remainingM / 1000).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
        })
      : tn(count, "Sauce connected ({n} nearby rider).", "Sauce connected ({n} nearby riders).");
    return { ok: true, count, message };
  } catch {
    return { ok: false, message: t("Sauce for Zwift is unreachable at this address.") };
  }
}

/**
 * Polls Sauce for Zwift, read-only (every 2 s while connected, every 5 s otherwise).
 * Nothing is stored on disk: the data is gone as soon as polling stops.
 */
export function watchSauceRivals(
  baseUrl: string,
  onSnapshot: (snapshot: RivalsSnapshot) => void,
  intervalMs = 2000,
): () => void {
  const clean = baseUrl.replace(/\/+$/, "");
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const poll = async () => {
    if (stopped) return;
    let connected = false;
    try {
      const res = await fetch(`${clean}/api/nearby/v1`, { signal: AbortSignal.timeout(1800) });
      if (res.ok && !stopped) {
        const { nearby, self } = parseSaucePayload(await res.json());
        connected = true;
        onSnapshot({ updatedAtMs: Date.now(), source: "sauce", nearby, ...(self && { self }) });
      }
    } catch {
      // Sauce is not running or is restarting: retry quietly at a slower pace.
    }
    if (!stopped) {
      timer = setTimeout(() => void poll(), connected ? intervalMs : Math.max(intervalMs, 5000));
    }
  };

  void poll();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
