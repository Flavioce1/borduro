import { useEffect, useRef, useState } from "react";
import { courseBrief, rideBriefEndM } from "../../../../src/race/brief";
import type { RivalsSnapshot } from "../../../../src/rivals/types";
import type { CourseMessage, DemoRide, GameProgressMessage, ProfileMessage, RideMode, ZwiftRouteInfo } from "../../../shared/api";
import { t, tn } from "../../../shared/i18n";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SensorPanel, useLinks } from "../components/Sensors";
import { PageHeading, ZwiftMark } from "../components/Shell";
import { TrainerHero } from "../components/TrainerHero";
import { fmtDecimal, fmtInt, fmtKm, parsePositive } from "../format";
import type { RaceSource } from "../race/engine";
import { ProfilePreview } from "./Profile";

export function Before({ profile, weightKg, recentKm, autoStartRace = false, mode = "race", onModeChange, onStart, onProfile }: {
  profile?: ProfileMessage;
  weightKg?: number;
  recentKm: number[];
  autoStartRace?: boolean;
  /** A race has a finish line and a target distance; a ride has neither. */
  mode?: RideMode;
  onModeChange?: (mode: RideMode) => void;
  onStart: (source: RaceSource, raceDistanceM: number, mode: RideMode) => void;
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
  const [course, setCourse] = useState<CourseMessage>();
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    void window.coach.getLiveGame().then(({ game, rivals, route, course: known }) => {
      if (game) setLiveGame(game);
      if (rivals) setLiveRivals(rivals);
      if (route) setZwiftRoute(route);
      if (known) setCourse(known);
    }, () => undefined);
    const stopGame = window.coach.onGameProgress(setLiveGame);
    const stopRivals = window.coach.onRivals(setLiveRivals);
    const stopRoute = window.coach.onZwiftRoute(setZwiftRoute);
    const stopCourse = window.coach.onCourse(setCourse);
    void window.coach.demoRide().then((ride) => { if (ride) setDemo(ride); }, () => undefined);
    const tick = setInterval(() => setNow(Date.now()), 5000);
    return () => {
      stopGame();
      stopRivals();
      stopRoute();
      stopCourse();
      clearInterval(tick);
    };
  }, []);

  const freshSauceSelf = liveRivals?.self && now - liveRivals.updatedAtMs < 15_000 ? liveRivals.self : undefined;
  const freshFit = liveGame?.progress && now - liveGame.progress.lastSampleMs < 90_000 ? liveGame.progress : undefined;
  const freshLogRoute = zwiftRoute && now - zwiftRoute.logMtimeMs < 2 * 3_600_000 ? zwiftRoute : undefined;
  const zwiftActive = freshSauceSelf !== undefined || freshFit !== undefined;
  // The route's finish in ride metres: where earlier rides logged it, else lead-in + length.
  const learnedFinishM =
    freshLogRoute && course?.finish?.basis === "learned" && Math.abs(course.route.routeM - freshLogRoute.routeDistanceM) <= 1 && Math.abs(course.route.leadinM - freshLogRoute.leadinM) <= 1
      ? Math.round(course.finish.finishM)
      : undefined;
  const routeTotalM = learnedFinishM ?? freshLogRoute?.totalDistanceM;

  useEffect(() => {
    if (userEditedKm) return;
    if (freshSauceSelf?.remainingM) {
      setKmText(fmtKm(freshSauceSelf.remainingM));
    } else if (routeTotalM) {
      setKmText(fmtKm(routeTotalM));
    }
  }, [userEditedKm, freshSauceSelf?.remainingM, routeTotalM]);

  const setKm = (value: string) => {
    setUserEditedKm(true);
    setKmText(value);
  };
  const distance = parsePositive(km);
  const ride = mode === "ride";
  const meters = ride || distance === undefined ? 0 : distance * 1000;
  const validDistance = ride || (meters > 0 && Number.isFinite(meters));
  const liveReady = power.state === "connected" || zwiftActive;
  const sourceReady = liveReady || demo !== undefined;
  const ready = profile?.ok === true && validDistance && sourceReady;

  /** Join a Zwift ride already under way: distance and race clock count from its start. */
  const join = () => {
    if (ready && liveReady) onStart({ kind: "sensors", fromRideStart: true }, meters, mode);
  };

  const start = () => {
    if (!ready) return;
    if (liveReady) onStart({ kind: "sensors" }, meters, mode);
    else if (demo) onStart({ kind: "demo", ...demo }, meters, mode);
  };

  useEffect(() => {
    if (!autoStartRace || autoStarted.current) return;
    if (ready && zwiftActive) {
      autoStarted.current = true;
      onStart({ kind: "sensors" }, meters, mode);
    }
  }, [autoStartRace, ready, zwiftActive, meters, mode, onStart]);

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
        ? t("Zwift ride in progress · {km} km ridden of {total} km", { km: fmtKm(freshFit.distanceM), total: fmtKm(routeTotalM ?? freshLogRoute.totalDistanceM) })
        : t("Zwift ride in progress · {km} km ridden", { km: fmtKm(freshFit.distanceM) })
      : freshLogRoute
        ? `${t("Zwift route detected · {km} km", { km: fmtKm(routeTotalM ?? freshLogRoute.totalDistanceM) })}${freshLogRoute.ascentM > 0 ? ` · ${t("{m} m climbing", { m: fmtInt(freshLogRoute.ascentM) })}` : ""}`
        : undefined;

  // Before the ride only: the course from its start to the finish (one lap in a ride), from the rider's earlier rides.
  const brief = course?.profile && !freshFit && (ride || meters > 0) ? courseBrief(course.profile, ride ? rideBriefEndM(course.profile) : meters) : undefined;
  const briefText = brief && [
    `${fmtKm(brief.km * 1000)} km`,
    brief.climbs > 0 ? tn(brief.climbs, "{n} climb", "{n} climbs") : t("no climb"),
    brief.finishClimb && t("the finish rises {km} km at {pct}%", { km: fmtKm(brief.finishClimb.lengthKm * 1000), pct: fmtDecimal(brief.finishClimb.gradePct) }),
    brief.knownKm < brief.km && t("profile known for the first {km} km", { km: fmtKm(brief.knownKm * 1000) }),
  ].filter(Boolean).join(" · ");

  return (
    <>
      <PageHeading title={ride ? t("Prepare a ride") : t("Prepare a race")} />
      <div className="start-grid">
        <ProfilePreview profile={profile} weightKg={weightKg} onProfile={onProfile}>
          <TrainerHero />
        </ProfilePreview>
        <form className="grid min-w-0 content-start gap-4" onSubmit={(event) => { event.preventDefault(); start(); }}>
          {zwiftSummary && (
            <div className="rise flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-border bg-secondary px-3.5 py-2.5">
              <p className="flex min-w-0 items-center gap-2 text-sm font-[540]" role="status">
                <ZwiftMark size={15} />
                <span>{zwiftSummary}</span>
              </p>
              {ready && liveReady && (
                <Button type="button" size="sm" onClick={join}>{t("Join")}</Button>
              )}
              {briefText && (
                <p className="w-full text-sm text-muted-foreground" data-testid="course-brief">
                  {t("Course from your earlier rides: {brief}", { brief: briefText })}
                </p>
              )}
            </div>
          )}
          <div className="panel px-4 py-1">
            <SensorPanel />
          </div>
          <Field className="gap-2">
            <FieldLabel id="start-mode-label">{t("Session")}</FieldLabel>
            <ToggleGroup
              variant="outline"
              type="single"
              value={mode}
              onValueChange={(value) => { if (value === "race" || value === "ride") onModeChange?.(value); }}
              aria-labelledby="start-mode-label"
              aria-describedby="start-mode-help"
              className="w-fit!"
            >
              <ToggleGroupItem value="race">{t("Race")}</ToggleGroupItem>
              <ToggleGroupItem value="ride">{t("Ride")}</ToggleGroupItem>
            </ToggleGroup>
            <p id="start-mode-help" className="text-sm text-muted-foreground">
              {ride ? t("No finish line: the coach talks time, intensity and zones.") : t("A finish line: the coach manages your reserve to it.")}
            </p>
          </Field>
          {!ride && <Field className="gap-2">
            <FieldLabel htmlFor="race-distance">{t("Target distance")}</FieldLabel>
            <InputGroup className="h-[58px] rounded-[14px]">
              <InputGroupInput id="race-distance" className="h-full px-4 text-[30px] font-[640] tracking-[-0.01em] [font-stretch:80%]" aria-describedby="race-distance-unit" inputMode="decimal" value={km} onChange={(event) => setKm(event.target.value)} />
              <InputGroupAddon align="inline-end" className="pr-4">
                <InputGroupText id="race-distance-unit" className="text-base">km</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
            {recentKm.length > 0 && (
              <div role="group" aria-label={t("Recent distances")} className="flex flex-wrap gap-1.5">
                {recentKm.map((recent) => (
                  <button key={recent} type="button" className="chip" aria-pressed={distance === recent} data-sfx="tap" onClick={() => setKm(fmtKm(recent * 1000))}>
                    {fmtKm(recent * 1000)} km
                  </button>
                ))}
              </div>
            )}
          </Field>}
          <div className="grid gap-2">
            <Button type="submit" className="start-button h-[54px] w-full rounded-[14px] text-base font-[660] [font-stretch:108%]" disabled={!ready} data-sfx="none">
              {ride ? t("Start the ride") : t("Start the race")}
            </Button>
            {reason && <p className="text-sm text-muted-foreground" role="status">{reason}</p>}
          </div>
        </form>
      </div>
    </>
  );
}
