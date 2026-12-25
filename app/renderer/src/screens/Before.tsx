import { useEffect, useMemo, useRef, useState } from "react";
import { courseBrief, rideBriefEndM } from "../../../../src/race/brief";
import { pacePlan } from "../../../../src/race/pacePlan";
import { GAME_NAMES } from "../../../../src/game/running";
import { ZWIFT_LOG_FRESH_MS } from "../../../../src/game/zwift";
import type { RivalsSnapshot } from "../../../../src/rivals/types";
import type { CourseMessage, DemoRide, GameProgressMessage, PendingRace, ProfileMessage, RideMode, ZwiftRouteInfo } from "../../../shared/api";
import { t, tn } from "../../../shared/i18n";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SensorPanel, useLinks } from "../components/Sensors";
import { GameIcon } from "../components/GameIcon";
import { PacePlanLine, PacePlanPanel, type PlanStatus } from "../components/PacePlan";
import { PageHeading, ZwiftMark } from "../components/Shell";
import { ScreenReaderState, screenNotice, useScreenReader } from "../components/ScreenReaderPanel";
import { TrainerHero } from "../components/TrainerHero";
import { clock, fmtDecimal, fmtDuration, fmtInt, fmtKm, parsePositive } from "../format";
import { useConfirm } from "../lib/confirm";
import type { RaceSource } from "../race/engine";
import { ProfilePreview } from "./Profile";

/** The race left by the last session, offered on the start screen. */
export interface InProgressOffer {
  race: Extract<PendingRace, { kind: "resumable" }>;
  resuming: boolean;
  /** What went wrong with the last button pressed, or empty. */
  error: string;
  onResume: () => void;
  onSave: () => void;
  onDiscard: () => void;
}

/** Zwift silent for this long, without a ride file to date the ride: the next activity is another ride. */
const NEW_RIDE_IDLE_MS = 120_000;
/** Read on screen, another ride is one seen this close to its start: a longer one is the last ride, back after its results. */
const NEW_RIDE_M = 500;

export function Before({ profile, weightKg, recentKm, autoStartRace = false, readScreen = false, onReadScreen, lastRaceEndMs, mode = "race", onModeChange, onStart, onDemo, onProfile, onSettings, inProgress }: {
  profile?: ProfileMessage;
  weightKg?: number;
  recentKm: number[];
  /** Starts by itself on a Zwift ride (setting), when the screen shown allows it. */
  autoStartRace?: boolean;
  /** The numbers on the game's screen are read (setting), and the button that turns it on. */
  readScreen?: boolean;
  onReadScreen?: () => void;
  /** When the last race of this session ended: the ride it took place in never starts another one by itself. */
  lastRaceEndMs?: number;
  /** A race has a finish line and a target distance; a ride has neither. */
  mode?: RideMode;
  onModeChange?: (mode: RideMode) => void;
  onStart: (source: RaceSource, raceDistanceM: number, mode: RideMode) => void;
  /** Tries the coach on a made-up race, without a home trainer. */
  onDemo?: () => void;
  onProfile: () => void;
  onSettings: () => void;
  inProgress?: InProgressOffer;
}) {
  const { power } = useLinks();
  const autoStarted = useRef(false);
  const idleSince = useRef(Date.now());
  const [seenIdle, setSeenIdle] = useState(false);
  const [km, setKmText] = useState(recentKm[0] !== undefined ? fmtKm(recentKm[0] * 1000) : "");
  const [userEditedKm, setUserEditedKm] = useState(false);
  /** The distance shown came from Zwift's route. */
  const filledIn = useRef(false);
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

  const { status: screen, reading: lastReading, download: downloadReader } = useScreenReader();
  const otherGame = screen?.game && screen.game !== "zwift" ? GAME_NAMES[screen.game] : undefined;
  // Zwift's route and files say nothing of a ride in another game.
  const freshSauceSelf = !otherGame && liveRivals?.self && now - liveRivals.updatedAtMs < 15_000 ? liveRivals.self : undefined;
  const freshFit = !otherGame && liveGame?.progress && !liveGame.progress.saved && now - liveGame.progress.lastSampleMs < 90_000 ? liveGame.progress : undefined;
  const freshLogRoute = !otherGame && zwiftRoute && now - zwiftRoute.logMtimeMs < 2 * 3_600_000 ? zwiftRoute : undefined;
  const zwiftActive = freshSauceSelf !== undefined || freshFit !== undefined;
  // Zwift writes its log every few seconds: a ride open in it, not pedalled yet, has no ride file to show.
  const zwiftOpen = freshLogRoute?.riding === true && now - freshLogRoute.logMtimeMs < ZWIFT_LOG_FRESH_MS;
  const zwiftAtStart = zwiftOpen && !zwiftActive && freshLogRoute.atStart;
  // Read on screen, a ride is under way once the rider moves.
  const reading = otherGame && screen?.state === "reading" ? lastReading : undefined;
  const riding = zwiftActive || (reading !== undefined && ((reading.speedKmh ?? 0) > 0 || (reading.distanceM ?? 0) > 0));
  // After a race, only another ride counts: one whose file started later, or activity after a silence of the game.
  useEffect(() => {
    if (!riding) idleSince.current = Date.now();
    else if (Date.now() - idleSince.current >= NEW_RIDE_IDLE_MS) setSeenIdle(true);
  }, [riding]);
  const rideStartMs = freshFit?.rideStartMs ?? reading?.rideStartMs;
  const newRide = lastRaceEndMs === undefined
    || (rideStartMs !== undefined ? rideStartMs > lastRaceEndMs : seenIdle && (reading?.distanceM ?? 0) <= NEW_RIDE_M);
  // The route's finish in ride metres: where earlier rides logged it, else lead-in + length.
  const learnedFinishM =
    freshLogRoute && course?.finish?.basis === "learned" && Math.abs(course.route.routeM - freshLogRoute.routeDistanceM) <= 1 && Math.abs(course.route.leadinM - freshLogRoute.leadinM) <= 1
      ? Math.round(course.finish.finishM)
      : undefined;
  const routeTotalM = learnedFinishM ?? freshLogRoute?.totalDistanceM;
  // Reopened during the cool-down, Borduro finds a ride past its finish: that race is over, only the rider starts
  // another one in it.
  const rideFinishM = (course?.rideStartMs !== undefined && course.rideStartMs === freshFit?.rideStartMs ? course.finish?.finishM : undefined) ?? routeTotalM;
  const raceOver = mode === "race" && !freshSauceSelf?.remainingM && freshFit !== undefined && rideFinishM !== undefined && freshFit.distanceM >= rideFinishM;

  useEffect(() => {
    if (userEditedKm) return;
    if (freshSauceSelf?.remainingM) {
      setKmText(fmtKm(freshSauceSelf.remainingM));
    } else if (routeTotalM) {
      setKmText(fmtKm(routeTotalM));
      filledIn.current = true;
    } else if (otherGame && filledIn.current) {
      // Filled in from Zwift's last route, before the other game was detected.
      setKmText(recentKm[0] !== undefined ? fmtKm(recentKm[0] * 1000) : "");
      filledIn.current = false;
    }
  }, [userEditedKm, freshSauceSelf?.remainingM, routeTotalM, otherGame]);

  const setKm = (value: string) => {
    setUserEditedKm(true);
    setKmText(value);
  };
  const distance = parsePositive(km);
  const ride = mode === "ride";
  const meters = ride || distance === undefined ? 0 : distance * 1000;
  const validDistance = ride || (meters > 0 && Number.isFinite(meters));
  // A game whose numbers are read, or a ride open in Zwift, is a source too, even before the first pedal stroke.
  const liveReady = power.state === "connected" || riding || reading !== undefined || zwiftOpen;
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
    // A race left by the last session waits for the rider's choice: a new one never starts over it by itself.
    if (!autoStartRace || autoStarted.current || inProgress) return;
    if (ready && riding && newRide && !raceOver) {
      autoStarted.current = true;
      // A distance filled in from the route counts from the start of the ride, already under way.
      const fromRoute = !userEditedKm && !freshSauceSelf?.remainingM && routeTotalM !== undefined;
      onStart({ kind: "sensors", ...(mode === "race" && fromRoute && { fromRideStart: true }) }, meters, mode);
    }
  }, [autoStartRace, ready, riding, newRide, raceOver, meters, mode, onStart, inProgress, userEditedKm, freshSauceSelf?.remainingM, routeTotalM]);

  const reason = !profile ? t("Computing your profile…")
    : !profile.ok ? t("In Settings, choose your rides folder, import .fit files, connect Strava, or type your best 5 and 20-minute powers.")
    : !sourceReady ? otherGame && !readScreen
      ? t("Connect a power sensor, or choose “Show its numbers”.")
      : otherGame && screen?.state === "needs-permission"
      ? t("Allow Borduro in macOS to read the game, or connect a power sensor.")
      : t("Connect a power sensor or start a ride in your game.")
    : !validDistance ? t("Enter the target distance.") : "";

  // The game's own figure counts from where it drops the rider, which its log does not give: only a finish measured
  // on an earlier ride is known to the hundred metres.
  const routeLength = freshLogRoute && (learnedFinishM !== undefined
    ? `${fmtKm(learnedFinishM)} km`
    : t("about {km} km", { km: fmtInt(freshLogRoute.totalDistanceM / 1000) }));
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
        ? `${zwiftOpen && freshLogRoute.name ? freshLogRoute.name : t("Zwift route detected")} · ${routeLength}${freshLogRoute.ascentM > 0 ? ` · ${t("{m} m climbing", { m: fmtInt(freshLogRoute.ascentM) })}` : ""}`
        : undefined;
  // A sensor and no sign of a game: the race can start, but nothing will tell the coach how far the finish is.
  const noGame = power.state === "connected" && screen !== undefined && !screen.game && zwiftSummary === undefined;
  // Nor will a game whose numbers are not read.
  const notRead = power.state === "connected" && otherGame !== undefined && !readScreen;

  // Before the ride only: the course from its start to the finish (one lap in a ride), from the rider's earlier rides.
  const brief = course?.profile && !otherGame && !freshFit && (ride || meters > 0) ? courseBrief(course.profile, ride ? rideBriefEndM(course.profile) : meters) : undefined;
  const briefText = brief && [
    `${fmtKm(brief.km * 1000)} km`,
    brief.climbs > 0 ? tn(brief.climbs, "{n} climb", "{n} climbs") : t("no climb"),
    brief.finishClimb && t("the finish rises {km} km at {pct}%", { km: fmtKm(brief.finishClimb.lengthKm * 1000), pct: fmtDecimal(brief.finishClimb.gradePct) }),
    brief.knownKm < brief.km && t("profile known for the first {km} km", { km: fmtKm(brief.knownKm * 1000) }),
  ].filter(Boolean).join(" · ");

  // Before the start of a race only: once the ride is under way, the coach takes over from the plan.
  const showPlan = !ride && meters > 0 && profile !== undefined && !riding && (otherGame !== undefined || freshLogRoute !== undefined);
  const loaded = profile?.ok ? profile : undefined;
  const courseProfile = course?.profile;
  const plan = useMemo<PlanStatus | undefined>(() => {
    if (!showPlan) return undefined;
    if (otherGame) return { ok: false, reason: "other-game", game: otherGame };
    if (!loaded) return { ok: false, reason: "no-profile" };
    return pacePlan({ course: courseProfile, toM: meters, model: loaded.model, weightKg, bests: loaded.rider });
  }, [showPlan, otherGame, loaded, courseProfile, meters, weightKg]);

  return (
    <>
      <PageHeading
        title={ride ? t("Prepare a ride") : t("Prepare a race")}
        // Not over a ride under way: the race window would then show made-up numbers next to the real ones.
        actions={onDemo && !riding && <Button type="button" variant="outline" size="sm" data-sfx="none" onClick={onDemo}>{t("Try a demo")}</Button>}
      />
      <div className="start-grid">
        <ProfilePreview profile={profile} weightKg={weightKg} onProfile={onProfile}>
          <TrainerHero />
        </ProfilePreview>
        <form className="grid min-w-0 content-start gap-3.5" onSubmit={(event) => { event.preventDefault(); start(); }}>
          {inProgress && <InProgressCard offer={inProgress} canResume={profile?.ok === true} now={now} />}
          {zwiftSummary && (
            <div className="rise flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-[14px] border border-border bg-secondary px-3.5 py-2.5">
              <p className="flex min-w-0 items-center gap-2 text-sm font-[540]" role="status">
                <ZwiftMark size={15} />
                <span>{zwiftSummary}</span>
              </p>
              {zwiftAtStart && (
                <p className="w-full text-sm text-muted-foreground" data-testid="zwift-at-start">{`${fmtInt(0)} km · ${fmtInt(0)} km/h`}</p>
              )}
              {ready && liveReady && (zwiftActive || !zwiftOpen) && (
                <Button type="button" size="sm" onClick={join}>{t("Join")}</Button>
              )}
              {briefText && (
                <p className="w-full text-sm text-muted-foreground" data-testid="course-brief">
                  {t("Course from your earlier rides: {brief}", { brief: briefText })}
                </p>
              )}
              {plan && <PacePlanLine status={plan} />}
            </div>
          )}
          {otherGame && screen && (
            <div className="rise grid gap-1 rounded-[14px] border border-border bg-secondary px-3.5 py-1.5" data-testid="game-detected">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex min-w-0 items-center gap-2 text-sm font-[620]" role="status">
                  {screen.game && <GameIcon game={screen.game} size={22} />}
                  <span>{t("{game} detected", { game: otherGame })}</span>
                </p>
                {!readScreen
                  ? <Button type="button" variant="outline" size="sm" onClick={onReadScreen}>{t("Show its numbers")}</Button>
                  : ready && riding && <Button type="button" size="sm" onClick={join}>{t("Join")}</Button>}
              </div>
              {readScreen
                ? <ScreenReaderState status={screen} reading={reading} onDownload={downloadReader} />
                : <p className="text-xs text-muted-foreground">{screenNotice()}</p>}
              {plan && <PacePlanLine status={plan} />}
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
              {ride ? t("No finish line: the coach talks time, intensity and zones.")
                : noGame ? t("No game detected on this computer: the distance will not count down. Open your game, or choose “Ride”.")
                : notRead ? t("{game} is not read: the distance will not count down. Choose “Show its numbers”, or “Ride”.", { game: otherGame })
                : t("A finish line: the coach manages your reserve to it.")}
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
            {profile?.ok === false && <Button type="button" variant="outline" className="w-fit" onClick={onSettings}>{t("Open Settings")}</Button>}
          </div>
        </form>
      </div>
      {plan?.ok && <PacePlanPanel plan={plan.plan} />}
    </>
  );
}

/** "Resume the race in progress, 14.2 km to go": resume it, save it as finished, or discard it (with a confirmation). */
function InProgressCard({ offer, canResume, now }: { offer: InProgressOffer; canResume: boolean; now: number }) {
  const discard = useConfirm(4000);
  const { race } = offer;
  const ride = race.mode === "ride";
  const title = ride
    ? race.doneM !== undefined ? t("Resume the ride in progress, {km} km ridden", { km: fmtKm(race.doneM) }) : t("Resume the ride in progress")
    : race.remainingM !== undefined ? t("Resume the race in progress, {km} km to go", { km: fmtKm(race.remainingM) }) : t("Resume the race in progress");
  const asked = race.journal.exchanges.length;
  const alerts = race.journal.alerts?.length ?? 0;
  const details = [
    t("Started at {time}", { time: clock(Date.parse(race.journal.date)) }),
    t("saved {duration} ago", { duration: fmtDuration(Math.max(0, (now - race.savedAtMs) / 1000)) }),
    race.reason === "game-file-growing" && t("the game is still recording this ride"),
    asked > 0 && tn(asked, "{n} question", "{n} questions"),
    alerts > 0 && tn(alerts, "{n} alert", "{n} alerts"),
  ].filter(Boolean).join(" · ");
  return (
    <section className="rise grid gap-3 rounded-[14px] border border-border bg-secondary px-3.5 py-3" aria-labelledby="in-progress-title" data-testid="race-in-progress">
      <div className="grid gap-1">
        <h2 id="in-progress-title" className="text-base font-[620]">{title}</h2>
        <p className="text-sm text-muted-foreground">{details}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={offer.onResume} disabled={!canResume || offer.resuming}>{t("Resume")}</Button>
        <Button type="button" size="sm" variant="outline" onClick={offer.onSave} disabled={offer.resuming}>{t("Save as finished")}</Button>
        {discard.armed
          ? <Button type="button" size="sm" variant="destructive" onClick={() => discard.confirm(offer.onDiscard)} disabled={offer.resuming}>{t("Confirm discard")}</Button>
          : <Button type="button" size="sm" variant="ghost" onClick={discard.arm} disabled={offer.resuming}>{t("Discard")}</Button>}
      </div>
      {offer.error && <p className="text-sm text-destructive" role="alert">{offer.error}</p>}
    </section>
  );
}
