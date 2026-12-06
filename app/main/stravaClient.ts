import type { RiderRecentRide } from "../../src/rivals/types";

export interface StravaSummary {
  ok: boolean;
  athleteName?: string;
  rides: RiderRecentRide[];
  weekKm: number;
  weekHours: number;
  message: string;
}

/**
 * Official Strava API v3 connector (read-only, on the user's authorized account).
 * Note: the Strava API only allows reading the authenticated account's activities, never
 * other riders' private history.
 */
export async function fetchStravaRecent(
  accessToken: string,
  baseUrl = "https://www.strava.com/api/v3",
): Promise<StravaSummary> {
  const clean = accessToken.trim();
  if (!clean) {
    return { ok: false, rides: [], weekKm: 0, weekHours: 0, message: "Enter a Strava access token." };
  }
  const headers = { authorization: `Bearer ${clean}` };
  try {
    const [athleteRes, actRes] = await Promise.all([
      fetch(`${baseUrl}/athlete`, { headers, signal: AbortSignal.timeout(4000) }),
      fetch(`${baseUrl}/athlete/activities?per_page=10`, { headers, signal: AbortSignal.timeout(4000) }),
    ]);

    if (athleteRes.status === 401 || actRes.status === 401) {
      return { ok: false, rides: [], weekKm: 0, weekHours: 0, message: "Strava token expired or rejected (401)." };
    }
    if (!actRes.ok) {
      return { ok: false, rides: [], weekKm: 0, weekHours: 0, message: `Strava returned error ${actRes.status}.` };
    }

    const athlete = athleteRes.ok ? ((await athleteRes.json()) as { firstname?: string; lastname?: string }) : undefined;
    const athleteName = [athlete?.firstname, athlete?.lastname].filter(Boolean).join(" ") || undefined;
    const raw = (await actRes.json()) as unknown;
    const items = Array.isArray(raw) ? raw : [];

    const now = Date.now();
    const weekCutoff = now - 7 * 86_400_000;
    let weekM = 0;
    let weekS = 0;

    const rides: RiderRecentRide[] = items
      .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
      .slice(0, 8)
      .map((a) => {
        const distM = typeof a.distance === "number" ? a.distance : 0;
        const movingS = typeof a.moving_time === "number" ? a.moving_time : 0;
        const dateStr = typeof a.start_date === "string" ? a.start_date : new Date().toISOString();
        const ts = Date.parse(dateStr);
        if (Number.isFinite(ts) && ts >= weekCutoff) {
          weekM += distM;
          weekS += movingS;
        }
        return {
          date: dateStr,
          name: typeof a.name === "string" ? a.name : "Ride",
          distanceKm: Math.round((distM / 1000) * 10) / 10,
          ...(typeof a.average_watts === "number" && Number.isFinite(a.average_watts) && {
            avgPowerW: Math.round(a.average_watts),
          }),
          ...(typeof a.average_heartrate === "number" && Number.isFinite(a.average_heartrate) && {
            avgHr: Math.round(a.average_heartrate),
          }),
          durationMin: Math.round(movingS / 60),
        };
      });

    const weekKm = Math.round((weekM / 1000) * 10) / 10;
    const weekHours = Math.round((weekS / 3600) * 10) / 10;
    return {
      ok: true,
      athleteName,
      rides,
      weekKm,
      weekHours,
      message: `Strava connected${athleteName ? ` (${athleteName})` : ""} · ${rides.length} recent ride${rides.length === 1 ? "" : "s"} (${weekKm} km in 7 days).`,
    };
  } catch {
    return { ok: false, rides: [], weekKm: 0, weekHours: 0, message: "Strava unreachable." };
  }
}
