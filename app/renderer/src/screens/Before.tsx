import { useEffect, useRef, useState } from "react";
import type { RivalsSnapshot } from "../../../../src/rivals/types";
import type { Sample } from "../../../../src/types";
import type { GameProgressMessage, ProfileMessage, ZwiftRouteInfo } from "../../../shared/api";
import { locale, t } from "../../../shared/i18n";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SensorPanel, useLinks } from "../components/Sensors";
import { PageHeading, ZwiftMark } from "../components/Shell";
import { fmtInt, fmtKm, parsePositive } from "../format";
import type { RaceSource } from "../race/engine";
import { ProfilePreview } from "./Profile";

type Mode = "sensors" | "replay";
type Replay = { file: string; samples: Sample[] };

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
  const [mode, setMode] = useState<Mode>("sensors");
  const [liveKm, setLiveKm] = useState(recentKm[0] !== undefined ? fmtKm(recentKm[0] * 1000) : "");
  const [userEditedKm, setUserEditedKm] = useState(false);
  const [replayKm, setReplayKm] = useState("");
  const [replay, setReplay] = useState<Replay>();
  const [speed, setSpeed] = useState(10);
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
      setLiveKm(fmtKm(freshSauceSelf.remainingM));
    } else if (freshLogRoute?.totalDistanceM) {
      setLiveKm(fmtKm(freshLogRoute.totalDistanceM));
    }
  }, [userEditedKm, freshSauceSelf?.remainingM, freshLogRoute?.totalDistanceM]);

  const isLive = mode === "sensors";
  const km = isLive ? liveKm : replayKm;
  const setKm = (value: string) => {
    if (isLive) {
      setUserEditedKm(true);
      setLiveKm(value);
    } else {
      setReplayKm(value);
    }
  };
  const distance = parsePositive(km);
  const meters = distance === undefined ? 0 : distance * 1000;
  const validDistance = meters > 0 && Number.isFinite(meters);
  const sourceReady = isLive ? power.state === "connected" || zwiftActive : replay !== undefined;
  const ready = profile?.ok === true && validDistance && sourceReady;

  /** Join a Zwift ride already under way: distance and race clock count from its start. */
  const join = () => {
    if (ready && isLive) onStart({ kind: "sensors", fromRideStart: true }, meters);
  };

  const start = () => {
    if (!ready) return;
    if (isLive) onStart({ kind: "sensors" }, meters);
    else if (replay) onStart({ kind: "replay", ...replay, speed }, meters);
  };

  useEffect(() => {
    if (!autoStartRace || autoStarted.current) return;
    if (isLive && ready && zwiftActive) {
      autoStarted.current = true;
      onStart({ kind: "sensors" }, meters);
    }
  }, [autoStartRace, isLive, ready, zwiftActive, meters, onStart]);

  const selectRide = (ride?: Replay) => {
    setReplay(ride);
    const first = ride?.samples.find((sample) => sample.distanceM !== undefined)?.distanceM;
    const last = ride?.samples.findLast((sample) => sample.distanceM !== undefined)?.distanceM;
    setReplayKm(first !== undefined && last !== undefined && last > first ? fmtKm(last - first) : "");
  };

  const reason = !profile ? t("Computing your profile…")
    : !profile.ok ? t("Check your rides folder in Settings.")
    : !sourceReady ? isLive ? t("Connect a power sensor or start a Zwift ride.") : t("Select a FIT ride.")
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
            <Tabs activationMode="manual" value={mode} onValueChange={(value) => {
              if (value === "sensors" || value === "replay") setMode(value);
            }}>
              <TabsList variant="line" aria-label={t("Race mode")} className="mb-2 gap-3">
                <TabsTrigger value="sensors" className="min-h-10 gap-1.5 transition-none"><ZwiftMark size={14} />{t("Zwift live")}</TabsTrigger>
                <TabsTrigger value="replay" className="min-h-10 transition-none">{t("FIT replay")}</TabsTrigger>
              </TabsList>
              <TabsContent value="sensors" className="grid gap-3">
                {zwiftSummary && (
                  <Alert className="flex flex-wrap items-center justify-between gap-2 bg-secondary/50 py-2.5">
                    <AlertDescription className="flex items-center gap-1.5 text-foreground" role="status">
                      <ZwiftMark size={14} />
                      <span>{zwiftSummary}</span>
                    </AlertDescription>
                    {ready && (
                      <Button type="button" size="sm" onClick={join}>{t("Join")}</Button>
                    )}
                  </Alert>
                )}
                <SensorPanel />
              </TabsContent>
              <TabsContent value="replay">
                <ReplayPicker replay={replay} onPick={selectRide} speed={speed} onSpeed={setSpeed} />
              </TabsContent>
            </Tabs>
            <Separator />
            <Field className="max-w-64 gap-2">
              <FieldLabel htmlFor="race-distance">{t("Target distance")}</FieldLabel>
              <InputGroup className="h-10">
                <InputGroupInput id="race-distance" aria-describedby="race-distance-unit" inputMode="decimal" value={km} onChange={(event) => setKm(event.target.value)} />
                <InputGroupAddon align="inline-end">
                  <InputGroupText id="race-distance-unit">km</InputGroupText>
                </InputGroupAddon>
              </InputGroup>
              {isLive && recentKm.length > 0 && (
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
                {isLive ? t("Start the race") : t("Start the replay")}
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

function ReplayPicker({ replay, onPick, speed, onSpeed }: {
  replay?: Replay;
  onPick: (ride?: Replay) => void;
  speed: number;
  onSpeed: (speed: number) => void;
}) {
  const [rides, setRides] = useState<{ file: string; sizeKb: number }[]>();
  const [file, setFile] = useState(replay?.file ?? "");
  const [message, setMessage] = useState("");
  const request = useRef(0);

  useEffect(() => {
    let active = true;
    void window.coach.listRides().then(
      (items) => { if (active) setRides(items); },
      () => { if (active) setMessage(t("Could not read the list of rides.")); },
    );
    return () => { active = false; request.current += 1; };
  }, []);

  const pick = async (choice: string) => {
    const id = ++request.current;
    setFile(choice);
    onPick();
    setMessage(choice ? t("Reading the ride…") : "");
    if (!choice) return;
    try {
      const samples = await window.coach.loadRide(choice);
      if (id !== request.current) return;
      if (samples.length < 2) {
        setMessage(t("This ride does not have enough data."));
        return;
      }
      onPick({ file: choice, samples });
      setMessage("");
    } catch {
      if (id === request.current) setMessage(t("Could not read this FIT ride."));
    }
  };

  return (
    <FieldGroup className="gap-4">
      <Field className="gap-2">
        <FieldLabel htmlFor="replay-ride">{t("Ride to replay")}</FieldLabel>
        <NativeSelect className="min-h-10" id="replay-ride" value={file} onChange={(event) => void pick(event.target.value)}>
          <NativeSelectOption value="">{rides?.length === 0 ? t("No rides available") : t("Choose a ride…")}</NativeSelectOption>
          {rides?.map(({ file: ride }) => <NativeSelectOption key={ride} value={ride}>{rideLabel(ride)}</NativeSelectOption>)}
        </NativeSelect>
        {(message || replay) && (
          <FieldDescription role="status">{message || t("{min} min ride", { min: fmtInt((replay?.samples.at(-1)?.t ?? 0) / 60) })}</FieldDescription>
        )}
      </Field>
      <Field orientation="horizontal" className="flex-wrap">
        <FieldTitle id="replay-speed">{t("Playback speed")}</FieldTitle>
        <ToggleGroup
          variant="outline"
          type="single"
          value={String(speed)}
          onValueChange={(value) => { if (value) onSpeed(Number(value)); }}
          aria-labelledby="replay-speed"
        >
          {[1, 10, 60].map((rate) => (
            <ToggleGroupItem key={rate} value={String(rate)}>×{rate}</ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Field>
    </FieldGroup>
  );
}

function rideLabel(file: string): string {
  const match = file.match(/^(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})/);
  if (!match) return file.replace(/\.fit$/i, "");
  const [year = 0, month = 1, day = 1, hour = 0, minute = 0] = match.slice(1).map(Number);
  return new Date(year, month - 1, day, hour, minute).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short", hourCycle: "h23" });
}
