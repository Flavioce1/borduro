import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ProfileMessage, StravaStatusMessage } from "../../../shared/api";
import { Metric, PageHeading, StravaMark } from "../components/Shell";
import { fmtDuration, fmtInt } from "../format";

const energy = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const wkgFormat = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function Profile({
  profile,
  weightKg,
  strava,
  onProfileReload,
  onSettings,
}: {
  profile?: ProfileMessage;
  weightKg?: number;
  strava?: StravaStatusMessage;
  onProfileReload?: () => void;
  onSettings: () => void;
}) {
  const [importNotice, setImportNotice] = useState("");

  const importFits = async () => {
    setImportNotice("");
    try {
      const { imported } = await window.coach.importFitFiles();
      if (imported > 0) {
        setImportNotice(`${imported} fichier${imported > 1 ? "s" : ""} .fit importé${imported > 1 ? "s" : ""}.`);
        onProfileReload?.();
      }
    } catch {
      setImportNotice("Impossible d’importer ces fichiers .fit.");
    }
  };

  return (
    <>
      <PageHeading
        title="Profil de puissance"
        actions={
          <>
            <Button type="button" variant="outline" onClick={() => void importFits()}>Importer .fit (Garmin / Strava)</Button>
            <Button type="button" variant="outline" onClick={onSettings}>Modifier le profil</Button>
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
                <h2 className="section-title">Meilleurs efforts</h2>
                <PowerCurveChart curve={profile.curve} cp={profile.model.cp} />
                <PowerTable curve={profile.curve} weightKg={weightKg} />
              </div>
            </>
          ) : <ProfileStatus profile={profile} />}
        </section>
        <aside className="grid gap-6">
          {strava?.ok && (
            <section aria-labelledby="strava-recent" className="grid gap-2">
              <h2 className="section-title flex items-center gap-1.5" id="strava-recent">
                <StravaMark size={15} />Activité récente (7 j)
              </h2>
              <p className="text-sm text-muted-foreground">
                {strava.weekKm.toFixed(1).replace(".", ",")} km · {strava.weekHours.toFixed(1).replace(".", ",")} h
              </p>
              {strava.rides.length > 0 && (
                <ul className="grid gap-1.5 text-sm">
                  {strava.rides.slice(0, 4).map((ride, idx) => (
                    <li key={`${ride.date}-${idx}`} className="flex items-baseline justify-between gap-2 border-b border-border pb-1.5 last:border-b-0">
                      <span className="truncate">{ride.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {ride.distanceKm.toFixed(1).replace(".", ",")} km{ride.avgPowerW ? ` · ${ride.avgPowerW} W` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <Separator className="mt-2" />
            </section>
          )}
          <div>
            <h2 className="section-title mb-3">Repères du coach</h2>
            <dl className="definition-list text-sm">
              <dt>Puissance critique</dt>
              <dd>Au-dessus de cette puissance, tu puises dans ta réserve.</dd>
              <dt>Réserve W′</dt>
              <dd>L’énergie estimée que tu peux dépenser au-dessus de ta puissance critique.</dd>
              <dt>Marge de sécurité</dt>
              <dd>La réduction appliquée à tes meilleurs efforts pour calculer ces valeurs.</dd>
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
        <CardTitle role="heading" aria-level={2}>Profil de puissance</CardTitle>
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
        <Button type="button" variant="outline" size="sm" onClick={onProfile}>Voir mon profil</Button>
      </CardFooter>
    </Card>
  );
}

type LoadedProfile = Extract<ProfileMessage, { ok: true }>;

function ProfileStatus({ profile }: { profile?: ProfileMessage }) {
  if (!profile) return <p className="text-sm text-muted-foreground" role="status">Lecture de tes sorties Zwift…</p>;
  if (profile.ok) return null;
  return (
    <Alert variant="destructive" className="break-all">
      <AlertDescription>{profile.error}</AlertDescription>
    </Alert>
  );
}

function ProfileMetrics({ profile, weightKg }: { profile: LoadedProfile; weightKg?: number }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-2" aria-label="Valeurs du profil">
      <Metric label="Puissance critique" value={fmtInt(profile.model.cp)} unit="W">
        {weightKg && <p className="text-xs text-muted-foreground">{wkgFormat.format(profile.model.cp / weightKg)} W/kg</p>}
      </Metric>
      <Metric label="Réserve W′" value={energy.format(profile.model.wPrime / 1000)} unit="kJ" />
    </div>
  );
}

function ProfileOrigin({ profile }: { profile: LoadedProfile }) {
  const count = profile.rides;
  const period = profile.windowDays > 0 && !profile.usedAllHistory
    ? `${profile.windowDays} derniers jours`
    : profile.usedAllHistory
      ? "tout l’historique (peu de sorties récentes)"
      : "tout l’historique";
  const imported = profile.importedRides > 0
    ? ` dont ${profile.importedRides} importée${profile.importedRides === 1 ? "" : "s"}`
    : "";
  const skipped = profile.skipped > 0
    ? ` · ${profile.skipped} fichier${profile.skipped === 1 ? "" : "s"} ignoré${profile.skipped === 1 ? "" : "s"}`
    : "";
  return <>{fmtInt(count)} sortie{count === 1 ? "" : "s"}{imported} ({period}) · Marge de {Math.round((1 - profile.safety) * 100)} %{skipped}</>;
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
      aria-label={`Courbe de puissance, puissance critique à ${fmtInt(cp)} watts`}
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
    <Table aria-label="Meilleurs efforts par durée">
      <TableHeader>
        <TableRow>
          <TableHead scope="col">Durée</TableHead>
          <TableHead scope="col"><span className="sr-only">Puissance relative au meilleur effort</span></TableHead>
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
            {weightKg && <TableCell className="text-right text-muted-foreground">{wkgFormat.format(watts / weightKg)}</TableCell>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
