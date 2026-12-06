import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ProfileMessage, StravaStatusMessage } from "../../../shared/api";
import { locale, t, tn } from "../../../shared/i18n";
import { Metric, PageHeading, StravaMark } from "../components/Shell";
import { StravaUpdate } from "../components/StravaPanel";
import { fmtDuration, fmtInt } from "../format";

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
      const { imported } = await window.coach.importFitFiles();
      if (imported > 0) {
        setImportNotice(tn(imported, "{n} .fit file imported.", "{n} .fit files imported."));
        onProfileReload?.();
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
      <div className="workspace-grid">
        <section className="grid gap-5">
          {profile?.ok ? (
            <>
              <ProfileMetrics profile={profile} weightKg={weightKg} />
              <p className="text-sm text-muted-foreground"><ProfileOrigin profile={profile} /></p>
              <Separator />
              <div className="grid gap-3">
                <h2 className="section-title">{t("Best efforts")}</h2>
                <PowerCurveChart curve={profile.curve} cp={profile.model.cp} />
                <PowerTable curve={profile.curve} weightKg={weightKg} />
              </div>
            </>
          ) : <ProfileStatus profile={profile} />}
        </section>
        <aside className="grid gap-6">
          {strava?.connected && (
            <section aria-labelledby="strava-recent" className="grid gap-2">
              <h2 className="section-title flex items-center gap-1.5" id="strava-recent">
                <StravaMark size={15} />{t("Recent activity (7 days)")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {fmtFixed(strava.weekKm, 1)} km · {fmtFixed(strava.weekHours, 1)} h
              </p>
              {strava.recent.length > 0 && (
                <ul className="grid gap-1.5 text-sm">
                  {strava.recent.slice(0, 4).map((ride, idx) => (
                    <li key={`${ride.date}-${idx}`} className="flex items-baseline justify-between gap-2 border-b border-border pb-1.5 last:border-b-0">
                      <span className="truncate">{ride.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {fmtFixed(ride.distanceKm, 1)} km{ride.avgPowerW ? ` · ${ride.avgPowerW} W` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <StravaUpdate status={strava} onChange={onStravaChange} />
              <Separator className="mt-2" />
            </section>
          )}
          <div>
            <h2 className="section-title mb-3">{t("Key terms")}</h2>
            <dl className="definition-list text-sm">
              <dt>{t("Critical power")}</dt>
              <dd>{t("Above this power, you draw on your reserve.")}</dd>
              <dt>{t("W′ reserve")}</dt>
              <dd>{t("The estimated energy you can spend above your critical power.")}</dd>
              <dt>{t("Safety margin")}</dt>
              <dd>{t("The reduction applied to your best efforts to compute these values.")}</dd>
            </dl>
          </div>
        </aside>
      </div>
    </>
  );
}

export function ProfilePreview({ profile, weightKg, onProfile }: { profile?: ProfileMessage; weightKg?: number; onProfile: () => void }) {
  return (
    <Card className="gap-3 rounded-lg py-4 shadow-none">
      <CardHeader className="px-4">
        <CardTitle role="heading" aria-level={2}>{t("Power profile")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-2 px-4">
        {profile?.ok ? (
          <>
            <ProfileMetrics profile={profile} weightKg={weightKg} />
            <p className="text-sm text-muted-foreground"><ProfileOrigin profile={profile} /></p>
          </>
        ) : <ProfileStatus profile={profile} />}
      </CardContent>
      <CardFooter className="px-4">
        <Button type="button" variant="outline" size="sm" onClick={onProfile}>{t("View profile")}</Button>
      </CardFooter>
    </Card>
  );
}

type LoadedProfile = Extract<ProfileMessage, { ok: true }>;

function ProfileStatus({ profile }: { profile?: ProfileMessage }) {
  if (!profile) return <p className="text-sm text-muted-foreground" role="status">{t("Reading your Zwift rides…")}</p>;
  if (profile.ok) return null;
  return (
    <Alert variant="destructive" className="break-all">
      <AlertDescription>{profile.error}</AlertDescription>
    </Alert>
  );
}

function ProfileMetrics({ profile, weightKg }: { profile: LoadedProfile; weightKg?: number }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-2" aria-label={t("Profile values")}>
      <Metric label={t("Critical power")} value={fmtInt(profile.model.cp)} unit="W">
        {weightKg && <p className="text-xs text-muted-foreground">{fmtFixed(profile.model.cp / weightKg, 2)} W/kg</p>}
      </Metric>
      <Metric label={t("W′ reserve")} value={fmtFixed(profile.model.wPrime / 1000, 1)} unit="kJ" />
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
  const margin = t("{percent}% margin", { percent: Math.round((1 - profile.safety) * 100) });
  const skipped = profile.skipped > 0
    ? ` · ${tn(profile.skipped, "{n} file skipped", "{n} files skipped")}`
    : "";
  return <>{ridesWithImports} ({period}) · {margin}{skipped}</>;
}

function PowerCurveChart({ curve, cp }: { curve: LoadedProfile["curve"]; cp: number }) {
  if (curve.length < 2) return null;
  const width = 460;
  const height = 112;
  const padX = 16;
  const padTop = 12;
  const padBottom = 24;
  const plotW = width - padX * 2;
  const plotH = height - padTop - padBottom;
  const maxWatts = Math.max(cp, ...curve.map((p) => p.watts)) * 1.06;
  const minLog = Math.log(curve[0]!.windowS);
  const maxLog = Math.log(curve[curve.length - 1]!.windowS);
  const span = Math.max(0.01, maxLog - minLog);
  const xFor = (windowS: number) => padX + ((Math.log(windowS) - minLog) / span) * plotW;
  const yFor = (watts: number) => padTop + plotH - (watts / maxWatts) * plotH;

  const points = curve.map((p) => ({ x: xFor(p.windowS), y: yFor(p.watts), ...p }));
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const area = `${line} L${points[points.length - 1]!.x.toFixed(1)},${(padTop + plotH).toFixed(1)} L${points[0]!.x.toFixed(1)},${(padTop + plotH).toFixed(1)} Z`;
  const cpY = yFor(cp);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-28 w-full overflow-visible"
      role="img"
      aria-label={t("Power curve, critical power at {watts} watts", { watts: fmtInt(cp) })}
    >
      <path d={area} fill="var(--secondary)" />
      <line x1={padX} y1={cpY} x2={width - padX} y2={cpY} stroke="var(--gold)" strokeDasharray="4 4" strokeWidth="1.25" />
      <path d={line} fill="none" stroke="var(--leaf)" strokeWidth="2.25" strokeLinejoin="round" strokeLinecap="round" />
      {points.map((p) => (
        <g key={p.windowS}>
          <circle cx={p.x} cy={p.y} r="3" fill="var(--forest)" />
          <text x={p.x} y={height - 6} textAnchor="middle" fontSize="11" fill="var(--muted-foreground)">
            {p.windowS % 60 === 0 ? `${p.windowS / 60}m` : `${p.windowS}s`}
          </text>
        </g>
      ))}
    </svg>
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
            <TableCell>{windowS % 60 === 0 ? `${windowS / 60} min` : fmtDuration(windowS)}</TableCell>
            <TableCell className="w-full min-w-20">
              <Progress className="h-1.5 [&>[data-slot=progress-indicator]]:bg-[var(--leaf)]" value={100 * watts / maxWatts} aria-hidden />
            </TableCell>
            <TableCell className="text-right font-semibold">{fmtInt(watts)}</TableCell>
            {weightKg && <TableCell className="text-right text-muted-foreground">{fmtFixed(watts / weightKg, 2)}</TableCell>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
