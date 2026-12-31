import { useState, type PointerEvent, type ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ProfileMessage, StravaStatusMessage } from "../../../shared/api";
import { locale, t, tn } from "../../../shared/i18n";
import { AnimatedNumber } from "../components/AnimatedNumber";
import { ProfileDoubtNote } from "../components/ProfileDoubtNote";
import { Metric, PageHeading, Panel, StravaMark } from "../components/Shell";
import { StravaUpdate } from "../components/StravaPanel";
import { ProgressPanel } from "../components/ProgressPanel";
import { fmtTypedDay } from "../components/TypedBests";
import { fmtInt, fmtWindow } from "../format";
import { axisStep } from "../lib/axis";
import { useWidth } from "../lib/useWidth";

/** Fixed number of decimals, in the current language ("12.4" or "12,4"). */
const fmtFixed = (n: number, digits: number) =>
  n.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function Profile({
  profile,
  weightKg,
  strava,
  onStravaChange,
  onProfileReload,
  onSettings,
}: {
  profile?: ProfileMessage;
  weightKg?: number;
  strava?: StravaStatusMessage;
  onStravaChange: (status: StravaStatusMessage) => void;
  onProfileReload?: () => void;
  onSettings: () => void;
}) {
  const [importNotice, setImportNotice] = useState("");

  const importFits = async () => {
    setImportNotice("");
    try {
      const { imported, refused } = await window.coach.importFitFiles();
      if (imported.length > 0) {
        setImportNotice(tn(imported.length, "{n} .fit file imported.", "{n} .fit files imported."));
        onProfileReload?.();
      } else if (refused.length > 0) {
        setImportNotice(t("Could not import these .fit files."));
      }
    } catch {
      setImportNotice(t("Could not import these .fit files."));
    }
  };

  return (
    <>
      <PageHeading
        title={t("Power profile")}
        actions={
          <>
            <Button type="button" variant="outline" onClick={() => void importFits()}>{t("Import .fit (Garmin / Strava)")}</Button>
            <Button type="button" variant="outline" onClick={onSettings}>{t("Edit profile")}</Button>
          </>
        }
      >
        {importNotice && <p role="status">{importNotice}</p>}
      </PageHeading>
      <div className="workspace-grid stagger">
        <div className="grid min-w-0 gap-5">
          {profile?.ok ? (
            <>
              <Panel>
                <ProfileMetrics profile={profile} weightKg={weightKg} />
                <ProfileDoubtNote model={profile.model} />
                <p className="mt-4 border-t border-border pt-3 text-[13px] text-muted-foreground"><ProfileOrigin profile={profile} /></p>
              </Panel>
              <ProgressPanel progress={profile.progress} />
              <Panel className="grid gap-4" aria-labelledby="best-efforts">
                <h2 className="section-title" id="best-efforts">{t("Best efforts")}</h2>
                {profile.typed && <p className="text-sm text-muted-foreground">{t("Only what you rode shows here, not the powers you typed.")}</p>}
                <PowerCurveChart curve={profile.curve} cp={profile.model.cp} weightKg={weightKg} />
                {profile.curve.length > 0 && <PowerTable curve={profile.curve} weightKg={weightKg} />}
              </Panel>
            </>
          ) : <ProfileStatus profile={profile} />}
        </div>
        <aside className="grid min-w-0 gap-5">
          {strava?.connected && (
            <Panel aria-labelledby="strava-recent" className="grid gap-3">
              <h2 className="section-title flex items-center gap-1.5" id="strava-recent">
                <StravaMark size={15} />{t("Recent activity (7 days)")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {fmtFixed(strava.weekKm, 1)} km · {fmtFixed(strava.weekHours, 1)} h
              </p>
              {strava.recent.length > 0 && (
                <ul className="grid min-w-0 text-sm">
                  {strava.recent.slice(0, 4).map((ride, idx) => (
                    <li key={`${ride.date}-${idx}`} className="flex min-w-0 items-baseline justify-between gap-2 border-b border-border py-2 last:border-b-0">
                      <span className="min-w-0 truncate" title={ride.name}>{ride.name || t("Ride")}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {fmtFixed(ride.distanceKm, 1)} km{ride.avgPowerW ? ` · ${ride.avgPowerW} W` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <StravaUpdate status={strava} onChange={onStravaChange} />
            </Panel>
          )}
          <Panel aria-labelledby="key-terms">
            <h2 className="section-title mb-3" id="key-terms">{t("Key terms")}</h2>
            <dl className="definition-list text-sm">
              <dt>{t("Critical power")}</dt>
              <dd>{t("Above this power, you draw on your reserve.")}</dd>
              <dt>{t("W′ reserve")}</dt>
              <dd>{t("The estimated energy you can spend above your critical power.")}</dd>
              <dt>{t("Load")}</dt>
              <dd>{t("Time and intensity of your rides: one hour at your critical power is worth 100.")}</dd>
              <dt>{t("Fitness and fatigue")}</dt>
              <dd>{t("Your average daily load over 42 days and over 7 days. Freshness is the difference.")}</dd>
              <dt>{t("Safety margin")}</dt>
              <dd className="mb-0">{t("The reduction applied to your best efforts to compute these values.")}</dd>
            </dl>
          </Panel>
        </aside>
      </div>
    </>
  );
}

/**
 * The profile on the start screen's stage: its heading and a way in above the hero (the 3D trainer, passed as
 * children), the two figures the coach reasons with below it.
 */
export function ProfilePreview({ profile, weightKg, onProfile, children }: {
  profile?: ProfileMessage;
  weightKg?: number;
  onProfile: () => void;
  children?: ReactNode;
}) {
  return (
    <section className="stage start-stage" aria-labelledby="profile-preview-title">
      <header className="relative z-10 flex items-center justify-between gap-3 px-5 pt-4">
        <h2 className="section-title" id="profile-preview-title">{t("Power profile")}</h2>
        <button type="button" className="stage-button" onClick={onProfile}>{t("View profile")}</button>
      </header>
      {children}
      <div className="relative z-10 grid gap-2 px-5 pb-5">
        {profile?.ok ? (
          <>
            <ProfileMetrics profile={profile} weightKg={weightKg} />
            <ProfileDoubtNote model={profile.model} />
            <p className="text-[13px] text-muted-foreground"><ProfileOrigin profile={profile} /></p>
          </>
        ) : <ProfileStatus profile={profile} />}
      </div>
    </section>
  );
}

type LoadedProfile = Extract<ProfileMessage, { ok: true }>;

function ProfileStatus({ profile }: { profile?: ProfileMessage }) {
  if (!profile) return <p className="text-sm text-muted-foreground" role="status">{t("Reading your rides…")}</p>;
  if (profile.ok) return null;
  return (
    <Alert variant="destructive" className="wrap-anywhere">
      <AlertDescription>{profile.error}</AlertDescription>
    </Alert>
  );
}

function ProfileMetrics({ profile, weightKg }: { profile: LoadedProfile; weightKg?: number }) {
  return (
    <div className="figure-strip" role="group" aria-label={t("Profile values")}>
      <Metric label={t("Critical power")} value={<AnimatedNumber value={profile.model.cp} from={0} format={fmtInt} durationMs={700} />} unit="W">
        {weightKg && <p className="text-xs text-muted-foreground">{fmtFixed(profile.model.cp / weightKg, 2)} W/kg</p>}
      </Metric>
      <Metric label={t("W′ reserve")} value={<AnimatedNumber value={profile.model.wPrime / 1000} from={0} format={(n) => fmtFixed(n, 1)} durationMs={700} />} unit="kJ" />
    </div>
  );
}

function ProfileOrigin({ profile }: { profile: LoadedProfile }) {
  const count = profile.rides;
  const period = profile.windowDays > 0 && !profile.usedAllHistory
    ? t("last {days} days", { days: profile.windowDays })
    : profile.usedAllHistory
      ? t("all time, few recent rides")
      : t("all time");
  const rides = tn(count, "{n} ride", "{n} rides", { n: fmtInt(count) });
  const withImports = profile.importedRides > 0
    ? tn(profile.importedRides, "{rides}, {n} imported ride", "{rides}, {n} imported rides", { rides })
    : rides;
  const ridesWithImports = profile.stravaRides > 0
    ? tn(profile.stravaRides, "{rides}, {n} from Strava", "{rides}, {n} from Strava", { rides: withImports })
    : withImports;
  const { typed } = profile;
  const date = typed && fmtTypedDay(typed.typedAtMs);
  const typedPowers = date && (typed.best5min && typed.best20min
    ? t("5 and 20-minute powers typed by you on {date}", { date })
    : typed.best5min ? t("5-minute power typed by you on {date}", { date }) : t("20-minute power typed by you on {date}", { date }));
  const sources = [count > 0 && ridesWithImports, typedPowers].filter(Boolean).join(" · ");
  const margin = t("{percent}% margin", { percent: Math.round((1 - profile.safety) * 100) });
  const skipped = profile.skipped > 0
    ? ` · ${tn(profile.skipped, "{n} file skipped", "{n} files skipped")}`
    : "";
  return <>{sources} ({period}) · {margin}{skipped}</>;
}

/**
 * Best power for each duration, on a logarithmic time axis, with critical power as a reference line.
 * Hovering shows the exact value; the table below gives every point to keyboard and screen-reader users.
 */
function PowerCurveChart({ curve, cp, weightKg }: { curve: LoadedProfile["curve"]; cp: number; weightKg?: number }) {
  const [ref, measured] = useWidth();
  const [active, setActive] = useState<number>();
  if (curve.length < 2) return null;
  const width = measured || 640;
  const height = 250;
  const left = 46;
  const right = 18;
  const top = 16;
  const bottom = 30;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const peak = Math.max(cp, ...curve.map((p) => p.watts));
  const step = axisStep(peak);
  const maxWatts = Math.ceil((peak * 1.04) / step) * step;
  const minLog = Math.log((curve[0] as LoadedProfile["curve"][number]).windowS);
  const maxLog = Math.log((curve[curve.length - 1] as LoadedProfile["curve"][number]).windowS);
  const span = Math.max(0.01, maxLog - minLog);
  const xFor = (windowS: number) => left + ((Math.log(windowS) - minLog) / span) * plotW;
  const yFor = (watts: number) => top + plotH - (watts / maxWatts) * plotH;
  const floorY = top + plotH;

  const points = curve.map((p) => ({ x: xFor(p.windowS), y: yFor(p.watts), ...p }));
  const first = points[0] as (typeof points)[number];
  const last = points[points.length - 1] as (typeof points)[number];
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const area = `${line} L${last.x.toFixed(1)},${floorY} L${first.x.toFixed(1)},${floorY} Z`;
  const cpY = yFor(cp);
  const ticks: number[] = [];
  for (let watts = 0; watts <= maxWatts + 1; watts += step) ticks.push(watts);
  // A duration label needs room: skip the ones that would touch the previous label.
  let lastLabelX = -Infinity;
  const labelled = points.map((p) => {
    const show = p.x - lastLabelX >= 44;
    if (show) lastLabelX = p.x;
    return show;
  });
  const hovered = active === undefined ? undefined : points[active];

  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const x = ((event.clientX - box.left) / box.width) * width;
    let nearest = 0;
    points.forEach((p, i) => {
      if (Math.abs(p.x - x) < Math.abs((points[nearest] as (typeof points)[number]).x - x)) nearest = i;
    });
    setActive(nearest);
  };

  return (
    <div ref={ref} className="relative" onPointerMove={onMove} onPointerLeave={() => setActive(undefined)}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="power-chart"
        role="img"
        aria-label={t("Power curve, critical power at {watts} watts", { watts: fmtInt(cp) })}
      >
        {ticks.map((watts) => (
          <g key={watts}>
            <line className="grid-line" x1={left} x2={width - right} y1={yFor(watts)} y2={yFor(watts)} />
            <text className="axis-label" x={left - 8} y={yFor(watts) + 4} textAnchor="end">{fmtInt(watts)}</text>
          </g>
        ))}
        <path className="area" d={area} />
        <line className="cp-line" x1={left} x2={width - right} y1={cpY} y2={cpY} />
        {/* On the left, where the curve of short efforts is far above the line. */}
        <text className="cp-label" x={left + 8} y={cpY - 6}>{t("Critical power")} · {fmtInt(cp)} W</text>
        <path className="curve" data-draw="true" pathLength={1} d={line} />
        {hovered && <line className="crosshair" x1={hovered.x} x2={hovered.x} y1={top} y2={floorY} />}
        {points.map((p, i) => (
          <g key={p.windowS}>
            <circle className="dot" cx={p.x} cy={p.y} r={i === active ? 6 : 4} />
            {labelled[i] && (
              <text className="axis-label" x={p.x} y={height - 8} textAnchor="middle">
                {p.windowS % 60 === 0 ? `${p.windowS / 60} min` : `${p.windowS} s`}
              </text>
            )}
          </g>
        ))}
      </svg>
      {hovered && (
        <div
          className="chart-tooltip"
          aria-hidden
          style={{ left: `${(hovered.x / width) * 100}%`, top: `${(hovered.y / height) * 100}%` }}
        >
          <span className="text-muted-foreground">{fmtWindow(hovered.windowS)}</span>
          <br />
          <strong>{fmtInt(hovered.watts)} W</strong>
          {weightKg && <span className="text-muted-foreground"> · {fmtFixed(hovered.watts / weightKg, 2)} W/kg</span>}
        </div>
      )}
    </div>
  );
}

function PowerTable({ curve, weightKg }: { curve: LoadedProfile["curve"]; weightKg?: number }) {
  const maxWatts = Math.max(1, ...curve.map((point) => point.watts));
  return (
    <Table aria-label={t("Best efforts by duration")}>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">{t("Duration")}</TableHead>
          <TableHead scope="col"><span className="sr-only">{t("Power relative to the best effort")}</span></TableHead>
          <TableHead scope="col" className="text-right">Watts</TableHead>
          {weightKg && <TableHead scope="col" className="text-right">W/kg</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {curve.map(({ windowS, watts }) => (
          <TableRow key={windowS}>
            <TableCell>{fmtWindow(windowS)}</TableCell>
            <TableCell className="w-full min-w-20">
              <div className="bar-track" aria-hidden><i style={{ "--value": watts / maxWatts } as React.CSSProperties} /></div>
            </TableCell>
            <TableCell className="text-right font-[640]">{fmtInt(watts)}</TableCell>
            {weightKg && <TableCell className="text-right text-muted-foreground">{fmtFixed(watts / weightKg, 2)}</TableCell>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
