import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { estimateRemaining } from "../../../../src/race/gameProgress";
import type { Metric as SensorMetric, Reading } from "../../../../src/sensors/liveReadings";
import type { GameProgressMessage } from "../../../shared/api";
import { SensorPanel, useLinks } from "../components/Sensors";
import { Metric, PageHeading, ZwiftMark } from "../components/Shell";
import { clock, fmtDuration, fmtInt, fmtKm, parsePositive } from "../format";
import { liveReadings, onValue, sensorLog } from "../race/liveSensors";

/**
 * Phase 0: test bench. Checks three technical risks before building the coach:
 * 1. sensors can be read over Bluetooth from Electron;
 * 2. that connection coexists with Zwift;
 * 3. the remaining distance can be tracked (entered at the start + Zwift's ride file).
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
        if (m.error) addLog("Zwift file unreadable right now (being written?)");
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
    addLog(`Start marked at ${fmtKm(covered)} km on the Zwift odometer`);
  };

  const allLog = [...log, ...sensorLog.map((text) => ({ at: 0, text }))];

  return (
    <>
      <Button type="button" variant="ghost" className="mb-2 -ml-2" onClick={onBack}>← Back to settings</Button>
      <PageHeading title="Diagnostic" actions={
        <div className="flex items-center gap-2">
          <Switch id="diagnostic-on-top" checked={onTop} onCheckedChange={toggleOnTop} />
          <Label htmlFor="diagnostic-on-top">Always on top</Label>
        </div>
      } />
      <div className="workspace-grid">
        <div className="grid gap-5">
          <section aria-labelledby="diagnostic-measures">
            <h2 className="section-title mb-3" id="diagnostic-measures">Live measures</h2>
            <div className="grid grid-cols-3 gap-3">
              <Figure label="Power" unit="W" reading={snap.power} rate={rate("power")} />
              <Figure label="Heart rate" unit="bpm" reading={snap.hr} rate={rate("hr")} />
              <Figure label="Cadence" unit="rpm" reading={snap.cadence} rate={rate("cadence")} />
            </div>
          </section>
          <Separator />
          <SensorPanel />
          <section aria-labelledby="diagnostic-log">
            <h2 className="section-title mb-2" id="diagnostic-log">Diagnostic log</h2>
            {allLog.length === 0 ? <p className="text-sm text-muted-foreground">No events yet.</p> : (
              <Table className="table-fixed" aria-label="Bluetooth and Zwift events">
                <TableHeader>
                  <TableRow><TableHead scope="col" className="w-24">Time</TableHead><TableHead scope="col">Event</TableHead></TableRow>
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
        <section className="grid justify-items-start gap-3" aria-labelledby="zwift-counter">
          <h2 className="section-title flex items-center gap-1.5" id="zwift-counter"><ZwiftMark />Zwift odometer</h2>
          <Field className="max-w-40 gap-2">
            <FieldLabel htmlFor="diagnostic-distance">Target distance</FieldLabel>
            <InputGroup>
              <InputGroupInput id="diagnostic-distance" aria-describedby="diagnostic-distance-unit" inputMode="decimal" value={raceKmText} onChange={(event) => setRaceKmText(event.target.value)} />
              <InputGroupAddon align="inline-end"><InputGroupText id="diagnostic-distance-unit">km</InputGroupText></InputGroupAddon>
            </InputGroup>
          </Field>
          <Button type="button" onClick={markStart} disabled={!progress || raceM <= 0}>Mark the start</Button>
          <Metric label="Remaining" value={remaining ? fmtKm(remaining.remainingM) : "—"} unit="km" />
          <p className="text-sm text-muted-foreground">
            {!game
              ? "Waiting for the Zwift ride file."
              : !progress
                ? "Zwift file found, no distance yet."
                : now - progress.lastSampleMs > 10 * 60_000
                  ? `No Zwift ride in progress. Last activity detected on ${new Date(progress.lastSampleMs).toLocaleString("en-US", { dateStyle: "short", timeStyle: "short", hourCycle: "h23" })}.`
                  : `Zwift odometer ${fmtKm(progress.distanceM)} km at ${fmtInt(progress.speedKmh)} km/h · reading from ${fmtDuration(
                      (now - progress.lastSampleMs) / 1000,
                    )} ago${medianInterval !== undefined ? ` · written about every ${fmtDuration(medianInterval)}` : ""}`}
          </p>
        </section>
      </div>
    </>
  );
}

function Figure(props: { label: string; unit: string; reading: Reading; rate: number }) {
  const { reading } = props;
  const status =
    reading.status === "ok"
      ? `${props.rate.toFixed(1)} readings/s`
      : reading.status === "missing"
        ? "no signal"
        : reading.status === "stale"
          ? `lost for ${fmtDuration((reading.ageMs ?? 0) / 1000)}`
          : `value rejected: ${fmtInt(reading.lastRaw ?? 0)}`;
  return (
    <Metric label={props.label} unit={props.unit} value={reading.value !== undefined ? fmtInt(reading.value) : "—"}>
      <p className="text-xs text-muted-foreground">{status}</p>
    </Metric>
  );
}
