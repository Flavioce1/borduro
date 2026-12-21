import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { estimateRemaining } from "../../../../src/race/gameProgress";
import type { Metric as SensorMetric, Reading } from "../../../../src/sensors/liveReadings";
import type { GameProgressMessage } from "../../../shared/api";
import { locale, t, tn } from "../../../shared/i18n";
import { SensorPanel, useLinks } from "../components/Sensors";
import { Metric, PageHeading, ZwiftMark } from "../components/Shell";
import { clock, fmtDecimal, fmtDuration, fmtInt, fmtKm, parsePositive } from "../format";
import { liveReadings, onValue, sensorLog, trainerStatus, trainerStatusLink } from "../race/liveSensors";
import { watchSensorsOnlyRide } from "../race/sensorsOnlyRide";
import type { SensorsOnlyAdapter } from "../../../../src/game/sensorsOnly";

/**
 * Phase 0: test bench. Checks three technical risks before building the coach:
 * 1. sensors can be read over Bluetooth from Electron;
 * 2. that connection coexists with Zwift;
 * 3. the remaining distance can be tracked (entered at the start + Zwift's ride file).
 * It also shows the game-independent layer: the grade the trainer reports, if it does, and the speed
 * and distance estimated from power (field test in docs/FIELD-TESTS.md).
 */

type LogLine = { at: number; text: string };

export function Bench({ onBack }: { onBack: () => void }) {
  const counts = useRef<Record<SensorMetric, number[]>>({ power: [], hr: [], cadence: [] });
  const [now, setNow] = useState(Date.now());
  const [log, setLog] = useState<LogLine[]>([]);
  const [onTop, setOnTop] = useState(false);
  const pinned = useRef(false);
  useLinks();

  const [raceKmText, setRaceKmText] = useState("");
  const [game, setGame] = useState<GameProgressMessage | undefined>();
  const [intervals, setIntervals] = useState<number[]>([]);
  const [startDistanceM, setStartDistanceM] = useState<number | undefined>();

  const addLog = (text: string) => setLog((l) => [{ at: Date.now(), text }, ...l].slice(0, 40));

  // Refresh 4 times per second (ages and states change even without a new reading).
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  useEffect(() => onValue((metric) => counts.current[metric].push(Date.now())), []);
  useEffect(
    () =>
      window.coach.onGameProgress((m) => {
        setGame(m);
        if (m.writeIntervalS !== undefined) setIntervals((xs) => [...xs, m.writeIntervalS as number].slice(-50));
        if (m.error) addLog(t("Zwift file unreadable right now (being written?)"));
      }),
    [],
  );

  useEffect(() => () => {
    if (pinned.current) window.coach.setAlwaysOnTop(false);
  }, []);

  const toggleOnTop = (checked: boolean) => {
    pinned.current = checked;
    window.coach.setAlwaysOnTop(checked);
    setOnTop(checked);
  };

  /** Readings received over the last 10 seconds, per second. */
  const rate = (metric: SensorMetric) => {
    const recent = counts.current[metric].filter((t) => now - t < 10_000);
    counts.current[metric] = recent;
    return recent.length / 10;
  };

  const snap = liveReadings.snapshot(now);
  const raceM = (parsePositive(raceKmText) ?? 0) * 1000;
  const progress = game?.progress;
  const remaining =
    progress && raceM > 0 && startDistanceM !== undefined
      ? estimateRemaining(raceM, startDistanceM, progress, now)
      : undefined;
  const sorted = [...intervals].sort((a, b) => a - b);
  const medianInterval = sorted.length ? sorted[Math.floor(sorted.length / 2)] : undefined;

  const markStart = () => {
    if (!progress) return;
    const lagS = Math.max(0, (Date.now() - progress.lastSampleMs) / 1000);
    const covered = progress.distanceM + (progress.speedKmh / 3.6) * lagS;
    setStartDistanceM(covered);
    addLog(t("Start marked at {km} km on the Zwift odometer", { km: fmtKm(covered) }));
  };

  const allLog = [...log, ...sensorLog.map((text) => ({ at: 0, text }))];

  return (
    <>
      <Button type="button" variant="ghost" size="sm" className="mb-3 -ml-2.5" data-sfx="back" onClick={onBack}><ArrowLeft aria-hidden />{t("Back to settings")}</Button>
      <PageHeading title={t("Diagnostic")} actions={
        <div className="flex items-center gap-2">
          <Switch id="diagnostic-on-top" checked={onTop} onCheckedChange={toggleOnTop} />
          <Label htmlFor="diagnostic-on-top">{t("Always on top")}</Label>
        </div>
      } />
      <div className="workspace-grid stagger">
        <div className="grid min-w-0 gap-5">
          <section className="panel panel-pad" aria-labelledby="diagnostic-measures">
            <h2 className="section-title mb-4" id="diagnostic-measures">{t("Live measures")}</h2>
            <div className="figure-strip" data-columns="3">
              <Figure label={t("Power")} unit="W" reading={snap.power} rate={rate("power")} />
              <Figure label={t("Heart rate")} unit="bpm" reading={snap.hr} rate={rate("hr")} />
              <Figure label={t("Cadence")} unit={t("rpm")} reading={snap.cadence} rate={rate("cadence")} />
            </div>
          </section>
          <div className="panel px-4 py-1"><SensorPanel /></div>
          <section className="panel panel-pad" aria-labelledby="diagnostic-log">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="section-title" id="diagnostic-log">{t("Diagnostic log")}</h2>
              <Button type="button" variant="outline" size="sm" onClick={() => void window.coach.showSensorLog().catch(() => addLog(t("Could not open the log file.")))}>{t("Show log file")}</Button>
            </div>
            <p className="mb-2 text-xs text-muted-foreground">{t("Connections, drop-outs and a summary per minute are also written to a log file on this computer.")}</p>
            {allLog.length === 0 ? <p className="text-sm text-muted-foreground">{t("No events yet.")}</p> : (
              <Table className="table-fixed" aria-label={t("Bluetooth and Zwift events")}>
                <TableHeader>
                  <TableRow><TableHead scope="col" className="w-24">{t("Clock")}</TableHead><TableHead scope="col">{t("Event")}</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {allLog.map((line, index) => (
                    <TableRow key={`${line.at}-${index}`}>
                      <TableCell>{line.at > 0 ? clock(line.at) : "—"}</TableCell>
                      <TableCell className="whitespace-normal wrap-anywhere">{line.text}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </section>
        </div>
        <div className="grid min-w-0 gap-5">
        <section className="panel panel-pad grid min-w-0 justify-items-start gap-4" aria-labelledby="zwift-counter">
          <h2 className="section-title flex items-center gap-1.5" id="zwift-counter"><ZwiftMark />{t("Zwift odometer")}</h2>
          <Field className="max-w-40 gap-2">
            <FieldLabel htmlFor="diagnostic-distance">{t("Target distance")}</FieldLabel>
            <InputGroup>
              <InputGroupInput id="diagnostic-distance" aria-describedby="diagnostic-distance-unit" inputMode="decimal" value={raceKmText} onChange={(event) => setRaceKmText(event.target.value)} />
              <InputGroupAddon align="inline-end"><InputGroupText id="diagnostic-distance-unit">km</InputGroupText></InputGroupAddon>
            </InputGroup>
          </Field>
          <Button type="button" onClick={markStart} disabled={!progress || raceM <= 0}>{t("Mark the start")}</Button>
          <Metric label={t("Remaining")} value={remaining ? fmtKm(remaining.remainingM) : "—"} unit="km" />
          <p className="text-sm text-muted-foreground">
            {!game
              ? t("Waiting for the Zwift ride file.")
              : !progress
                ? t("Zwift file found, no distance yet.")
                : now - progress.lastSampleMs > 10 * 60_000
                  ? t("No Zwift ride in progress. Last activity detected on {date}.", {
                      date: new Date(progress.lastSampleMs).toLocaleString(locale(), { dateStyle: "short", timeStyle: "short", hourCycle: "h23" }),
                    })
                  : `${t("Zwift odometer {km} km at {speed} km/h · reading from {age} ago", {
                      km: fmtKm(progress.distanceM),
                      speed: fmtInt(progress.speedKmh),
                      age: fmtDuration((now - progress.lastSampleMs) / 1000),
                    })}${medianInterval !== undefined ? ` · ${t("written about every {interval}", { interval: fmtDuration(medianInterval) })}` : ""}`}
          </p>
        </section>
        <TrainerGradePanel now={now} />
        <EstimatedRidePanel now={now} game={progress && now - progress.lastSampleMs < 30_000 ? progress.speedKmh : undefined} />
        </div>
      </div>
    </>
  );
}

function Figure(props: { label: string; unit: string; reading: Reading; rate: number }) {
  const { reading } = props;
  const status =
    reading.status === "ok"
      ? t("{rate} readings/s", { rate: fmtDecimal(props.rate) })
      : reading.status === "missing"
        ? t("no signal")
        : reading.status === "stale"
          ? t("lost for {duration}", { duration: fmtDuration((reading.ageMs ?? 0) / 1000) })
          : t("value rejected: {value}", { value: fmtInt(reading.lastRaw ?? 0) });
  return (
    <Metric label={props.label} unit={props.unit} value={reading.value !== undefined ? fmtInt(reading.value) : "—"}>
      <p className="text-xs text-muted-foreground">{status}</p>
    </Metric>
  );
}

/** Whether the trainer shares the grade the game sends it (Fitness Machine Status): the field test. */
function TrainerGradePanel({ now }: { now: number }) {
  const grade = trainerStatus.grade(now);
  const sim = trainerStatus.lastSimulation?.simulation;
  const last = trainerStatus.last;
  const state =
    trainerStatusLink === "idle"
      ? t("Connect a smart trainer to listen for the grade it receives.")
      : trainerStatusLink === "unavailable"
        ? t("This trainer does not share its status (no Fitness Machine Status).")
        : trainerStatus.notifications === 0
          ? t("Listening. Nothing received yet: ride in the game to change the grade.")
          : tn(trainerStatus.notifications, "{n} status notification, {grades} with a grade", "{n} status notifications, {grades} with a grade", {
              grades: trainerStatus.simulations,
            });
  const gradeNote =
    grade.status === "missing"
      ? t("none received")
      : grade.status === "aberrant"
        ? t("value rejected: {value}", { value: fmtDecimal(grade.lastRaw) })
        : grade.status === "stale"
          ? t("lost for {duration}", { duration: fmtDuration(grade.ageMs / 1000) })
          : t("{age} ago", { age: fmtDuration(grade.ageMs / 1000) });
  return (
    <section className="panel panel-pad grid min-w-0 gap-3" aria-labelledby="trainer-grade">
      <h2 className="section-title" id="trainer-grade">{t("Trainer grade")}</h2>
      <Metric label={t("Grade")} value={grade.status === "ok" || grade.status === "stale" ? fmtDecimal(grade.value) : "—"} unit="%">
        <p className="text-xs text-muted-foreground">{gradeNote}</p>
      </Metric>
      <p className="text-sm text-muted-foreground">{state}</p>
      {sim && (
        <p className="text-xs text-muted-foreground">
          {t("Last simulation: wind {wind} m/s · Crr {crr} · Cw {cw}", { wind: sim.windSpeedMs.toFixed(1), crr: sim.crr.toFixed(4), cw: sim.cw.toFixed(2) })}
        </p>
      )}
      {last && (
        <p className="text-xs text-muted-foreground">
          {t("Last status: {status}, {age} ago", { status: `0x${last.status.opCode.toString(16).padStart(2, "0")} ${last.status.kind}`, age: fmtDuration((now - last.atMs) / 1000) })}
        </p>
      )}
      <p className="text-xs text-muted-foreground">{t("Not yet field-tested: a trainer may not share the grade while a game controls it.")}</p>
    </section>
  );
}

/** Speed and distance estimated from power alone, as a game without live data would need. */
function EstimatedRidePanel({ now, game }: { now: number; game: number | undefined }) {
  const [ride, setRide] = useState<SensorsOnlyAdapter | undefined>();
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void window.coach.getSettings().then((settings) => {
      if (cancelled) return;
      const watch = watchSensorsOnlyRide({ ...(settings.weightKg !== undefined && { riderKg: settings.weightKg }) });
      stop = watch.stop;
      setRide(watch.adapter);
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);
  const progress = ride?.live(now).progress;
  const detail = ride?.detail();
  const ageS = progress ? (now - progress.atMs) / 1000 : undefined;
  const note = !detail
    ? ""
    : detail.missing === "weight"
      ? t("Set your weight in Settings to estimate speed and distance.")
      : detail.missing === "power"
        ? t("Waiting for power.")
        : detail.gradeSource === "trainer"
          ? t("On the trainer's grade.")
          : t("On a flat road: the trainer reports no grade.");
  return (
    <section className="panel panel-pad grid min-w-0 justify-items-start gap-3" aria-labelledby="estimated-ride">
      <h2 className="section-title" id="estimated-ride">{t("Estimated from power")}</h2>
      <div className="figure-strip w-full">
        <Metric label={t("Speed")} value={progress ? `≈ ${fmtDecimal(progress.value.speedKmh)}` : "—"} unit="km/h">
          {game !== undefined && <p className="text-xs text-muted-foreground">{t("Zwift: {speed} km/h", { speed: fmtDecimal(game) })}</p>}
        </Metric>
        <Metric label={t("Distance")} value={progress ? `≈ ${fmtKm(progress.value.distanceM)}` : "—"} unit="km">
          {ageS !== undefined && ageS > 3 && <p className="text-xs text-muted-foreground">{t("lost for {duration}", { duration: fmtDuration(ageS) })}</p>}
        </Metric>
      </div>
      <p className="text-sm text-muted-foreground">{note}</p>
      {detail && !detail.missing && (
        <p className="text-xs text-muted-foreground">
          {t("Estimate: {trainer} on the trainer's grade, {flat} on a flat road, {gap} without power", {
            trainer: fmtDuration(detail.trainerGradeS),
            flat: fmtDuration(detail.flatGradeS),
            gap: fmtDuration(detail.gapS),
          })}
        </p>
      )}
      <Button type="button" variant="outline" size="sm" onClick={() => ride?.reset()} disabled={!progress}>{t("Reset the estimate")}</Button>
    </section>
  );
}
