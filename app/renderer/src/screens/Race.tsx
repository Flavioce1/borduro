import { ChevronDown, Mic, Moon, Pause, Play, Send, Square, Sun, Users, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/affectui/badge";
import { Spinner } from "@/components/affectui/spinner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { NearbyRider } from "../../../../src/rivals/types";
import type { Reading } from "../../../../src/sensors/liveReadings";
import { Metric, ZwiftMark } from "../components/Shell";
import { fmtClock, fmtDuration, fmtInt, fmtKm, parsePositive } from "../format";
import type { RaceEngine } from "../race/engine";
import { MAX_RECORDING_MS, VoiceRecorder } from "../race/recorder";
import { speak, stopSpeech } from "../race/speech";
import { shortcutLabel } from "../shortcuts";

export const verdictWords = { go: "Oui", partial: "Partiel", no: "Non" };
const FRESH_MS = 60_000;
const wkgFmt = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function Race({
  engine,
  voiceEnabled,
  raceDark,
  onToggleVoice,
  onToggleDark,
  onFinish,
}: {
  engine: RaceEngine;
  voiceEnabled: boolean;
  raceDark: boolean;
  onToggleVoice: () => void;
  onToggleDark: () => void;
  onFinish: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  const [question, setQuestion] = useState("");
  const [typing, setTyping] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [riderFilter, setRiderFilter] = useState<"all" | "ahead" | "group">("all");
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [recalKm, setRecalKm] = useState("");
  const [shortcutWarning, setShortcutWarning] = useState(false);
  const [voiceState, setVoiceState] = useState<"idle" | "recording" | "transcribing">("idle");
  const [voiceNotice, setVoiceNotice] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const otherQuestion = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const lastSpokenAt = useRef<number>(0);
  const recorder = useRef<VoiceRecorder | undefined>(undefined);
  const recordLimitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const stopAndTranscribe = useCallback(async () => {
    clearTimeout(recordLimitTimer.current);
    const active = recorder.current;
    if (!active?.recording) return;
    setVoiceState("transcribing");
    setVoiceNotice("");
    try {
      const wav = await active.stop();
      const result = await window.coach.transcribeAudio(wav);
      if (result.ok && result.text) {
        setVoiceState("idle");
        void engine.ask(result.text, { transcribeMs: result.ms });
      } else {
        setVoiceState("idle");
        setVoiceNotice(result.error ?? "Transcription impossible.");
      }
    } catch {
      setVoiceState("idle");
      setVoiceNotice("Impossible de transcrire l’enregistrement.");
    }
  }, [engine]);

  const toggleVoiceCapture = useCallback(async () => {
    if (voiceState === "transcribing") return;
    if (voiceState === "recording") {
      await stopAndTranscribe();
      return;
    }
    setVoiceNotice("");
    stopSpeech();
    try {
      recorder.current ??= new VoiceRecorder();
      await recorder.current.start();
      setVoiceState("recording");
      recordLimitTimer.current = setTimeout(() => void stopAndTranscribe(), MAX_RECORDING_MS);
    } catch (e) {
      setVoiceState("idle");
      setVoiceNotice(e instanceof Error ? e.message : "Micro indisponible.");
    }
  }, [voiceState, stopAndTranscribe]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  useEffect(() => window.coach.onShortcutAsk((text) => void engine.ask(text)), [engine]);
  useEffect(() => window.coach.onShortcutVoice(() => void toggleVoiceCapture()), [toggleVoiceCapture]);
  useEffect(() => window.coach.onShortcutWarning((failed) => setShortcutWarning(failed.length > 0)), []);
  useEffect(() => () => {
    clearTimeout(recordLimitTimer.current);
    recorder.current?.cancel();
    stopSpeech();
  }, []);
  useEffect(() => {
    if (!voiceEnabled) stopSpeech();
  }, [voiceEnabled]);
  useEffect(() => {
    if (!confirmEnd) return;
    const id = setTimeout(() => setConfirmEnd(false), 4000);
    return () => clearTimeout(id);
  }, [confirmEnd]);
  useEffect(() => {
    if (typing) input.current?.focus();
    else if (returnFocus.current) {
      otherQuestion.current?.focus();
      returnFocus.current = false;
    }
  }, [typing]);

  const last = engine.exchanges[0];
  useEffect(() => {
    if (!voiceEnabled || !last || last.ms === undefined) return;
    if (lastSpokenAt.current === last.atMs) return;
    lastSpokenAt.current = last.atMs;
    speak(last.text ?? last.quickText);
  }, [voiceEnabled, last, last?.ms, last?.text]);

  const ageMs = last ? Math.max(0, now - last.atMs) : 0;
  const fresh = ageMs < FRESH_MS;
  const pending = last !== undefined && last.ms === undefined;
  const progress = engine.progress();
  const completed = progress ? 1 - progress.remainingM / engine.raceDistanceM : 0;
  const { power, hr, cadence } = engine.readings.snapshot(now);
  const speed = engine.liveSpeedKmh();
  const avg30 = power.status === "ok" ? engine.session.average(30) : undefined;
  const avg5m = power.status === "ok" ? engine.session.average(300) : undefined;
  const reserve = engine.session.balancePercent;
  const title = !last ? "Coach prêt" : last.refused ? "Données insuffisantes" : last.verdict ? verdictWords[last.verdict] : "Analyse";
  const text = last?.text ?? (last?.verdict ? withoutHeadline(last.quickText) : last?.quickText);
  const responseTime = last?.ms !== undefined && !last.refused ? (last.ms / 1000).toFixed(1).replace(".", ",") : undefined;
  const replay = engine.source.kind === "replay";
  const groupAhead = engine.groupAheadSummary();
  const riders = engine.nearbyRiders();
  const visibleRiders = riders.filter((r) => {
    if (riderFilter === "ahead") return r.gapS > 1.5;
    if (riderFilter === "group") return Math.abs(r.gapS) <= 1.5;
    return true;
  });
  const source = engine.sourceLabel();

  function send() {
    const value = question.trim();
    if (!value) return;
    setQuestion("");
    closeQuestion();
    void engine.ask(value);
  }

  function closeQuestion() {
    returnFocus.current = true;
    setTyping(false);
  }

  function applyRecalibration() {
    const km = parsePositive(recalKm);
    if (km === undefined) return;
    engine.calibrateRemainingKm(km);
    setRecalKm("");
  }

  function toggleExpanded() {
    const next = !expanded;
    setExpanded(next);
    window.coach.setRaceExpanded(next);
  }

  return (
    <main
      className={expanded ? "grid min-h-full bg-background text-foreground md:grid-cols-[352px_minmax(0,1fr)]" : "race-shell bg-background text-foreground"}
      data-theme={raceDark ? "dark" : undefined}
    >
      <div className="race-shell min-w-0">
        <header className="px-4 pt-2.5 pb-2">
          <div className="mb-1 flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              {!replay && <ZwiftMark size={13} />}
              <span>{source}</span>
            </p>
            <div className="flex items-center gap-0.5">
              {replay && !engine.replayDone && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => engine.togglePause()}
                  aria-label={engine.paused ? "Reprendre le rejeu" : "Mettre le rejeu en pause"}
                >
                  {engine.paused ? <Play className="size-3.5" aria-hidden /> : <Pause className="size-3.5" aria-hidden />}
                </Button>
              )}
              <Button
                type="button"
                variant={expanded ? "secondary" : "ghost"}
                size="xs"
                aria-pressed={expanded}
                aria-label={expanded ? "Masquer les tableaux Peloton et Mes données" : "Afficher les tableaux Peloton et Mes données"}
                onClick={toggleExpanded}
              >
                <Users className="size-3.5" aria-hidden />
                <span>{riders.length > 0 ? riders.length : "Peloton"}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-pressed={voiceEnabled}
                aria-label={voiceEnabled ? "Couper la voix du coach" : "Activer la voix du coach"}
                onClick={onToggleVoice}
              >
                {voiceEnabled ? <Volume2 className="size-3.5" aria-hidden /> : <VolumeX className="size-3.5 text-muted-foreground" aria-hidden />}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-pressed={raceDark}
                aria-label={raceDark ? "Passer en thème clair" : "Passer en thème sombre"}
                onClick={onToggleDark}
              >
                {raceDark ? <Sun className="size-3.5" aria-hidden /> : <Moon className="size-3.5" aria-hidden />}
              </Button>
            </div>
          </div>
          <div className="flex items-end justify-between gap-2">
            <Metric label="Distance restante" value={progress ? fmtKm(progress.remainingM) : "—"} unit="km" />
            <div className="text-right">
              <Metric label="Chrono" value={fmtClock(engine.elapsedS())} />
            </div>
          </div>
        </header>
        <Progress className="h-1 rounded-none [&>[data-slot=progress-indicator]]:transition-none" value={clampPercent(completed * 100)} aria-hidden />

        <Alert
          role="region"
          aria-label="Conseil du coach"
          data-verdict={fresh ? last?.verdict : undefined}
          className="coach-stage flex flex-1 flex-col justify-center gap-2 rounded-none border-0 bg-[var(--verdict-bg,var(--background))] px-4 py-4"
        >
          <div aria-live="polite">
            <h1 className={last?.verdict ? "coach-verdict" : "coach-title"}>{title}</h1>
            <p className="mt-1 text-base/5 wrap-anywhere">{text ?? "Pose une question pendant la course."}</p>
          </div>
          {voiceState !== "idle" ? (
            <p className="flex items-center gap-1.5 text-xs font-medium text-foreground" role="status">
              <Spinner />
              {voiceState === "recording" ? `Écoute en cours… (${shortcutLabel("V")} pour envoyer)` : "Transcription locale…"}
            </p>
          ) : voiceNotice ? (
            <p className="text-xs text-muted-foreground" role="status">{voiceNotice}</p>
          ) : last && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {pending && <Spinner />}
              {!fresh ? "Conseil ancien · actualise-le"
                : pending ? "Le coach formule…"
                : ageMs < 5000 ? "À l’instant" : `Il y a ${fmtDuration(ageMs / 1000)}`}
            </p>
          )}
        </Alert>
        <Separator />

        <section className="grid grid-cols-2 gap-3 px-4 py-3" aria-label="Mesures principales">
          <Metric label="Réserve W′" value={fmtInt(reserve)} unit="%">
            <Progress className="mt-1 h-1.5 bg-[var(--reserve-bg)] [&>[data-slot=progress-indicator]]:bg-[var(--gold)] [&>[data-slot=progress-indicator]]:transition-none" value={clampPercent(reserve)} aria-hidden />
            {reserve < 0 && <p className="text-xs text-muted-foreground">Au-delà de ton profil</p>}
          </Metric>
          <Metric label="Puissance · 30 s" value={avg30 === undefined ? "—" : fmtInt(avg30)} unit="W">
            <p className="text-xs text-muted-foreground">{power.status === "ok" ? `${fmtInt(power.value ?? 0)} W maintenant` : readingText(power)}</p>
          </Metric>
        </section>
        <section className="grid grid-cols-3 gap-2 border-t px-4 py-2" aria-label="Mesures en direct">
          <LiveValue label="Cardio" reading={hr} unit="bpm" />
          <LiveValue label="Cadence" reading={cadence} unit="tr/min" />
          <div className="min-w-0">
            <p className="text-xs leading-tight text-muted-foreground">Vitesse</p>
            <p className="text-lg font-semibold tabular-nums">
              {speed === undefined ? "—" : fmtInt(speed)}<span className="ml-1 text-xs font-medium text-muted-foreground">km/h</span>
            </p>
          </div>
        </section>

        {typing ? (
          <div className="grid gap-1.5 px-3 pb-3">
            <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); send(); }}>
              <FieldLabel className="sr-only" htmlFor="question">Ta question</FieldLabel>
              <InputGroup className="h-11">
                <InputGroupInput
                  id="question"
                  ref={input}
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Escape") closeQuestion(); }}
                  placeholder="+80 W pendant 2 min ?"
                  autoComplete="off"
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton type="submit" size="icon-sm" aria-label="Envoyer" disabled={!question.trim()}><Send aria-hidden /></InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
              <Button type="button" variant="outline" size="icon" className="size-11" aria-label="Fermer la question" onClick={closeQuestion}><X aria-hidden /></Button>
            </form>
            {engine.hasFreshRivals && (
              <div className="flex flex-wrap gap-1.5">
                <Button type="button" variant="outline" size="xs" onClick={() => { closeQuestion(); void engine.ask("je reste ici ou je saute ?"); }}>Je saute ?</Button>
                <Button type="button" variant="outline" size="xs" onClick={() => { closeQuestion(); void engine.ask("celui devant est-il fort ?"); }}>Celui devant ?</Button>
                <Button type="button" variant="outline" size="xs" onClick={() => { closeQuestion(); void engine.ask("quel est l'état de forme des autres autour de moi ?"); }}>Forme peloton</Button>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_auto_auto] items-stretch gap-1.5 px-3 pb-3">
            <AskButton primary label="Attaquer ?" hint={shortcutLabel("A")} onClick={() => void engine.ask("je peux attaquer ?")} />
            <AskButton label="Mon état ?" hint={shortcutLabel("E")} onClick={() => void engine.ask("comment je suis ?")} />
            <Button
              type="button"
              variant={voiceState === "recording" ? "destructive" : "outline"}
              className="h-full px-2.5"
              disabled={voiceState === "transcribing"}
              onClick={() => void toggleVoiceCapture()}
              aria-label={voiceState === "recording" ? "Arrêter et envoyer la question vocale" : `Poser une question à la voix (${shortcutLabel("V")})`}
              aria-pressed={voiceState === "recording"}
            >
              {voiceState === "recording" ? <Square className="size-4" aria-hidden /> : <Mic className="size-4" aria-hidden />}
            </Button>
            <Button ref={otherQuestion} type="button" variant="outline" className="h-full px-2.5" onClick={() => setTyping(true)} aria-label="Poser une autre question">Autre</Button>
          </div>
        )}

        <Separator />
        <footer className="flex items-start justify-between gap-1 px-2 py-1">
          <div className="min-w-0 flex-1">
            <Collapsible>
              <CollapsibleTrigger asChild>
                <Button type="button" variant="ghost" className="[&[data-state=open]>svg]:rotate-180">
                  Détails<ChevronDown aria-hidden />
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="grid gap-2.5 px-2 pt-1 pb-2">
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  <dt>Distance cible</dt><dd>{fmtKm(engine.raceDistanceM)} km</dd>
                  {groupAhead && <><dt>Groupe devant</dt><dd>{groupAhead}</dd></>}
                  {!replay && progress && progress.lagS >= 20 && (
                    <><dt>Retard Zwift</dt><dd>{fmtDuration(progress.lagS)}</dd></>
                  )}
                  {responseTime && <><dt>Réponse</dt><dd>{responseTime} s{last?.error ? " · calcul local" : ""}</dd></>}
                </dl>
                {replay && !engine.replayDone && (
                  <div className="flex flex-wrap items-center gap-2">
                    <ToggleGroup
                      variant="outline"
                      type="single"
                      size="sm"
                      value={String(engine.replaySpeed)}
                      onValueChange={(value) => { if (value) engine.setReplaySpeed(Number(value)); }}
                      aria-label="Vitesse du rejeu"
                    >
                      {[1, 10, 60].map((rate) => (
                        <ToggleGroupItem key={rate} value={String(rate)}>×{rate}</ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                  </div>
                )}
                {!replay && (
                  <form className="flex items-center gap-1.5" onSubmit={(event) => { event.preventDefault(); applyRecalibration(); }}>
                    <FieldLabel className="sr-only" htmlFor="recal-km">Recaler la distance restante (km)</FieldLabel>
                    <InputGroup className="h-8 max-w-36">
                      <InputGroupInput
                        id="recal-km"
                        inputMode="decimal"
                        value={recalKm}
                        onChange={(event) => setRecalKm(event.target.value)}
                        placeholder="Recaler (km)"
                      />
                      <InputGroupAddon align="inline-end">
                        <InputGroupButton type="submit" size="xs" disabled={parsePositive(recalKm) === undefined}>OK</InputGroupButton>
                      </InputGroupAddon>
                    </InputGroup>
                  </form>
                )}
                {shortcutWarning && (
                  <p className="text-xs text-muted-foreground">Un raccourci global est déjà utilisé par une autre app.</p>
                )}
              </CollapsibleContent>
            </Collapsible>
            {engine.replayDone && <p className="px-2 text-xs text-muted-foreground" role="status">Rejeu terminé</p>}
          </div>
          {confirmEnd ? (
            <Button type="button" variant="destructive" size="sm" className="mt-0.5" onClick={onFinish}>Confirmer</Button>
          ) : (
            <Button type="button" variant="ghost" onClick={() => setConfirmEnd(true)}>Terminer</Button>
          )}
        </footer>
      </div>

      {expanded && (
        <aside className="flex min-w-0 flex-col gap-4 border-t border-border p-4 md:border-t-0 md:border-l" aria-label="Tableaux de course">
          <section aria-labelledby="my-live-table">
            <h2 id="my-live-table" className="section-title mb-2">Mes données</h2>
            <Table aria-label="Mes données en direct" className="text-xs">
              <TableHeader>
                <TableRow>
                  <TableHead>Watts</TableHead>
                  <TableHead>30 s / 5 min</TableHead>
                  <TableHead>Cardio</TableHead>
                  <TableHead>Cadence</TableHead>
                  <TableHead className="text-right">Vitesse</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell className="font-semibold">
                    {power.status === "ok" && power.value !== undefined ? `${fmtInt(power.value)} W` : "—"}
                    {power.status === "ok" && power.value !== undefined && engine.myWeightKg && (
                      <span className="ml-1 font-normal text-muted-foreground">
                        ({wkgFmt.format(power.value / engine.myWeightKg)})
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    {avg30 !== undefined ? `${fmtInt(avg30)}` : "—"} / {avg5m !== undefined ? `${fmtInt(avg5m)} W` : "—"}
                  </TableCell>
                  <TableCell>{readingText(hr, "bpm")}</TableCell>
                  <TableCell>{readingText(cadence, "tr/min")}</TableCell>
                  <TableCell className="text-right">
                    {progress && progress.speedKmh > 0 ? `${wkgFmt.format(progress.speedKmh)} km/h` : "—"}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </section>

          <Separator />

          <section className="flex min-h-0 flex-1 flex-col gap-2" aria-labelledby="nearby-riders-table">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="nearby-riders-table" className="section-title">
                Coureurs autour {riders.length > 0 ? `(${riders.length})` : ""}
              </h2>
              <div className="flex flex-wrap items-center gap-1.5">
                {riders.length > 0 && (
                  <ToggleGroup
                    variant="outline"
                    type="single"
                    size="sm"
                    value={riderFilter}
                    onValueChange={(value) => { if (value === "all" || value === "ahead" || value === "group") setRiderFilter(value); }}
                    aria-label="Filtrer les coureurs"
                  >
                    <ToggleGroupItem value="all" className="h-6 px-2 text-xs">Tous</ToggleGroupItem>
                    <ToggleGroupItem value="ahead" className="h-6 px-2 text-xs">Devant</ToggleGroupItem>
                    <ToggleGroupItem value="group" className="h-6 px-2 text-xs">Groupe</ToggleGroupItem>
                  </ToggleGroup>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={riders.length === 0}
                  onClick={() => void engine.ask("quel est l'état de forme des autres autour de moi ?")}
                >
                  Analyser le peloton
                </Button>
              </div>
            </div>
            {riders.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Aucun coureur détecté pour l’instant. Lance Sauce for Zwift pour afficher le tableau complet (nom, drapeau, watts, cardio, cadence, draft).
              </p>
            ) : (
              <div className="min-h-0 flex-1 overflow-auto">
                <Table aria-label="Coureurs autour en direct" className="text-xs">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-16">Écart</TableHead>
                      <TableHead>Coureur</TableHead>
                      <TableHead className="text-right">Watts / FTP</TableHead>
                      <TableHead className="text-right">FC / Cad.</TableHead>
                      <TableHead className="text-right">Vit. / Draft</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleRiders.map((rider) => (
                      <RiderRow
                        key={rider.id}
                        rider={rider}
                        onInspect={() =>
                          void engine.ask(`Quel est l'état de forme de ${rider.firstName ?? rider.name} ?`, {
                            targetRiderId: rider.id,
                          })
                        }
                      />
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </section>
        </aside>
      )}
    </main>
  );
}

function RiderRow({ rider, onInspect }: { rider: NearbyRider; onInspect: () => void }) {
  const gapLabel = `${rider.gapS > 0 ? "+" : ""}${wkgFmt.format(rider.gapS)} s`;
  return (
    <TableRow>
      <TableCell className={rider.gapS > 1.5 ? "font-medium" : "text-muted-foreground"}>{gapLabel}</TableCell>
      <TableCell className="whitespace-normal">
        <div className="flex flex-wrap items-center gap-1.5">
          {rider.flag && <span title={rider.country}>{rider.flag}</span>}
          <Button
            type="button"
            variant="link"
            className="h-auto p-0 text-left text-xs font-medium"
            onClick={onInspect}
            title="Demander au coach l’état de forme de ce coureur"
          >
            {rider.name}
          </Button>
          {rider.category && <Badge size="sm">{rider.category}</Badge>}
        </div>
        {(rider.country || rider.team || rider.racingScore) && (
          <p className="text-[11px] text-muted-foreground">
            {[rider.country, rider.team, rider.racingScore ? `RS ${rider.racingScore}` : undefined].filter(Boolean).join(" · ")}
          </p>
        )}
      </TableCell>
      <TableCell className="text-right">
        <div className="font-medium">{rider.powerW !== undefined ? `${fmtInt(rider.powerW)} W` : "—"}</div>
        <div className="text-[11px] text-muted-foreground">
          {[
            rider.wkg !== undefined ? `${wkgFmt.format(rider.wkg)} W/kg` : undefined,
            rider.ftpWkg !== undefined ? `FTP ${wkgFmt.format(rider.ftpWkg)}` : undefined,
          ].filter(Boolean).join(" · ") || "—"}
        </div>
      </TableCell>
      <TableCell className="text-right">
        <div>{rider.hr !== undefined ? `${fmtInt(rider.hr)} bpm` : "—"}</div>
        {rider.cadence !== undefined && <div className="text-[11px] text-muted-foreground">{fmtInt(rider.cadence)} rpm</div>}
      </TableCell>
      <TableCell className="text-right">
        <div>{rider.speedKmh !== undefined ? `${wkgFmt.format(rider.speedKmh)}` : "—"}</div>
        {rider.draftW !== undefined && rider.draftW > 0 && (
          <div className="text-[11px] text-muted-foreground">-{fmtInt(rider.draftW)} W</div>
        )}
      </TableCell>
    </TableRow>
  );
}

function AskButton({ label, hint, onClick, primary = false }: { label: string; hint: string; onClick: () => void; primary?: boolean }) {
  return (
    <Button
      type="button"
      variant={primary ? "default" : "outline"}
      className="grid h-auto min-h-13 justify-items-start justify-start gap-0.5 px-2.5 py-2 text-left"
      onClick={onClick}
    >
      {label}
      <Kbd className={primary ? "bg-primary-foreground/15 text-primary-foreground" : undefined}>{hint}</Kbd>
    </Button>
  );
}

function withoutHeadline(text: string): string {
  const index = text.indexOf(" : ");
  return index >= 0 ? text.slice(index + 3) : text;
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, value));
}

/** Valeur compacte toujours visible (cardio, cadence) : la valeur, ou l'etat du capteur. */
function LiveValue({ label, reading, unit }: { label: string; reading: Reading; unit: string }) {
  const ok = reading.status === "ok" && reading.value !== undefined;
  return (
    <div className="min-w-0">
      <p className="text-xs leading-tight text-muted-foreground">{label}</p>
      <p className={ok ? "text-lg font-semibold tabular-nums" : "pt-1 text-xs text-muted-foreground"}>
        {ok ? fmtInt(reading.value ?? 0) : readingText(reading)}
        {ok && <span className="ml-1 text-xs font-medium text-muted-foreground">{unit}</span>}
      </p>
    </div>
  );
}

function readingText(reading: Reading, unit = ""): string {
  if (reading.status === "ok" && reading.value !== undefined) return `${fmtInt(reading.value)} ${unit}`.trim();
  if (reading.status === "missing") return "Aucune mesure";
  if (reading.status === "stale") return "Signal perdu";
  return "Valeur rejetée";
}
