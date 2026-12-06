import { useEffect, useRef, useState } from "react";
import type { RivalsSnapshot } from "../../../../src/rivals/types";
import type { DemoRide, GameProgressMessage, ProfileMessage, ZwiftRouteInfo } from "../../../shared/api";
import { t } from "../../../shared/i18n";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Separator } from "@/components/ui/separator";
import { SensorPanel, useLinks } from "../components/Sensors";
import { PageHeading, ZwiftMark } from "../components/Shell";
import { fmtInt, fmtKm, parsePositive } from "../format";
import type { RaceSource } from "../race/engine";
import { ProfilePreview } from "./Profile";

export function Before({ profile, weightKg, recentKm, autoStartRace = false, onStart, onProfile }: {
  profile?: ProfileMessage;
  weightKg?: number;
  recentKm: number[];
  autoStartRace?: boolean;
  onStart: (source: RaceSource, raceDistanceM: number) => void;
  onProfile: () => void;
}) {
  const { power } = useLinks();
  const autoStarted = useRef(false);
  const [km, setKmText] = useState(recentKm[0] !== undefined ? fmtKm(recentKm[0] * 1000) : "");
  const [userEditedKm, setUserEditedKm] = useState(false);
  const [demo, setDemo] = useState<DemoRide>();
  const [liveGame, setLiveGame] = useState<GameProgressMessage>();
  const [liveRivals, setLiveRivals] = useState<RivalsSnapshot>();
  const [zwiftRoute, setZwiftRoute] = useState<ZwiftRouteInfo>();
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    void window.coach.getLiveGame().then(({ game, rivals, route }) => {
      if (game) setLiveGame(game);
      if (rivals) setLiveRivals(rivals);
      if (route) setZwiftRoute(route);
    }, () => undefined);
    const stopGame = window.coach.onGameProgress(setLiveGame);
    const stopRivals = window.coach.onRivals(setLiveRivals);
    const stopRoute = window.coach.onZwiftRoute(setZwiftRoute);
    void window.coach.demoRide().then((ride) => { if (ride) setDemo(ride); }, () => undefined);
    const tick = setInterval(() => setNow(Date.now()), 5000);
    return () => {
      stopGame();
      stopRivals();
      stopRoute();
      clearInterval(tick);
    };
  }, []);

  const freshSauceSelf = liveRivals?.self && now - liveRivals.updatedAtMs < 15_000 ? liveRivals.self : undefined;
  const freshFit = liveGame?.progress && now - liveGame.progress.lastSampleMs < 90_000 ? liveGame.progress : undefined;
  const freshLogRoute = zwiftRoute && now - zwiftRoute.logMtimeMs < 2 * 3_600_000 ? zwiftRoute : undefined;
  const zwiftActive = freshSauceSelf !== undefined || freshFit !== undefined;

  useEffect(() => {
    if (userEditedKm) return;
    if (freshSauceSelf?.remainingM) {
      setKmText(fmtKm(freshSauceSelf.remainingM));
    } else if (freshLogRoute?.totalDistanceM) {
      setKmText(fmtKm(freshLogRoute.totalDistanceM));
    }
  }, [userEditedKm, freshSauceSelf?.remainingM, freshLogRoute?.totalDistanceM]);

  const setKm = (value: string) => {
    setUserEditedKm(true);
    setKmText(value);
  };
  const distance = parsePositive(km);
  const meters = distance === undefined ? 0 : distance * 1000;
  const validDistance = meters > 0 && Number.isFinite(meters);
  const liveReady = power.state === "connected" || zwiftActive;
  const sourceReady = liveReady || demo !== undefined;
  const ready = profile?.ok === true && validDistance && sourceReady;

  /** Join a Zwift ride already under way: distance and race clock count from its start. */
  const join = () => {
    if (ready && liveReady) onStart({ kind: "sensors", fromRideStart: true }, meters);
  };

  const start = () => {
    if (!ready) return;
    if (liveReady) onStart({ kind: "sensors" }, meters);
    else if (demo) onStart({ kind: "demo", ...demo }, meters);
  };

  useEffect(() => {
    if (!autoStartRace || autoStarted.current) return;
    if (ready && zwiftActive) {
      autoStarted.current = true;
      onStart({ kind: "sensors" }, meters);
    }
  }, [autoStartRace, ready, zwiftActive, meters, onStart]);

  const reason = !profile ? t("Computing your profile…")
    : !profile.ok ? t("Check your rides folder in Settings.")
    : !sourceReady ? t("Connect a power sensor or start a Zwift ride.")
    : !validDistance ? t("Enter the target distance.") : "";

  const zwiftSummary = freshSauceSelf
    ? `${freshSauceSelf.eventName ? t("Zwift race detected ({event})", { event: freshSauceSelf.eventName }) : t("Zwift ride detected")}${
        freshSauceSelf.remainingM ? ` · ${t("{km} km to go", { km: fmtKm(freshSauceSelf.remainingM) })}`
        : freshSauceSelf.distanceM ? ` · ${t("{km} km ridden", { km: fmtKm(freshSauceSelf.distanceM) })}` : ""
      }`
    : freshFit
      ? freshLogRoute
        ? t("Zwift ride in progress · {km} km ridden of {total} km", { km: fmtKm(freshFit.distanceM), total: fmtKm(freshLogRoute.totalDistanceM) })
        : t("Zwift ride in progress · {km} km ridden", { km: fmtKm(freshFit.distanceM) })
      : freshLogRoute
        ? `${t("Zwift route detected · {km} km", { km: fmtKm(freshLogRoute.totalDistanceM) })}${freshLogRoute.ascentM > 0 ? ` · ${t("{m} m climbing", { m: fmtInt(freshLogRoute.ascentM) })}` : ""}`
        : undefined;

  return (
    <>
      <PageHeading title={t("Prepare a race")} />
      <div className="workspace-grid">
        <form onSubmit={(event) => { event.preventDefault(); start(); }}>
          <FieldGroup className="gap-5">
            <div className="grid gap-3">
              {zwiftSummary && (
                <Alert className="flex flex-wrap items-center justify-between gap-2 bg-secondary/50 py-2.5">
                  <AlertDescription className="flex items-center gap-1.5 text-foreground" role="status">
                    <ZwiftMark size={14} />
                    <span>{zwiftSummary}</span>
                  </AlertDescription>
                  {ready && liveReady && (
                    <Button type="button" size="sm" onClick={join}>{t("Join")}</Button>
                  )}
                </Alert>
              )}
              <SensorPanel />
            </div>
            <Separator />
            <Field className="max-w-64 gap-2">
              <FieldLabel htmlFor="race-distance">{t("Target distance")}</FieldLabel>
              <InputGroup className="h-10">
                <InputGroupInput id="race-distance" aria-describedby="race-distance-unit" inputMode="decimal" value={km} onChange={(event) => setKm(event.target.value)} />
                <InputGroupAddon align="inline-end">
                  <InputGroupText id="race-distance-unit">km</InputGroupText>
                </InputGroupAddon>
              </InputGroup>
              {recentKm.length > 0 && (
                <ButtonGroup aria-label={t("Recent distances")} className="w-full flex-wrap gap-y-1">
                  {recentKm.map((recent) => (
                    <Button key={recent} type="button" size="sm" variant="outline" aria-pressed={distance === recent} className="aria-pressed:bg-secondary" onClick={() => setKm(fmtKm(recent * 1000))}>
                      {fmtKm(recent * 1000)} km
                    </Button>
                  ))}
                </ButtonGroup>
              )}
            </Field>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Button type="submit" className="min-h-11" disabled={!ready}>
                {t("Start the race")}
              </Button>
              {reason && <p className="text-sm text-muted-foreground" role="status">{reason}</p>}
            </div>
          </FieldGroup>
        </form>
        <ProfilePreview profile={profile} weightKg={weightKg} onProfile={onProfile} />
      </div>
    </>
  );
}
