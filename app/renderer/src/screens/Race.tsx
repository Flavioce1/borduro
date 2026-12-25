import { Activity, ChevronDown, Mic, Moon, Send, Square, Sun, Users, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Badge } from "@/components/affectui/badge";
import { Spinner } from "@/components/affectui/spinner";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Verdict } from "../../../../src/coach/decide";
import { GAME_NAMES } from "../../../../src/game/running";
import type { NearbyRider } from "../../../../src/rivals/types";
import type { Reading } from "../../../../src/sensors/liveReadings";
import { AnimatedNumber } from "../components/AnimatedNumber";
import { GameIcon } from "../components/GameIcon";
import { reliefNow, ReliefStrip, type Relief } from "../components/ReliefStrip";
import { Metric } from "../components/Shell";
import { StreamText } from "../components/StreamText";
import { t } from "../../../shared/i18n";
import { fmtClock, fmtDecimal, fmtDuration, fmtFixed, fmtInt, fmtKm, parsePositive } from "../format";
import { AnswerReader, FRESH_MS } from "../race/answerReader";
import type { RaceEngine, ResumeReport } from "../race/engine";
import { microphoneProblem, VoiceRecorder } from "../race/recorder";
import { isSpeaking, prepareVoice, speak, startSpeech, stopSpeech } from "../race/speech";
import { playSfx } from "../sfx/sfx";
import { remoteKeyMessage, shortcutLabel } from "../shortcuts";
import { useConfirm } from "../lib/confirm";

/** The verdict as a one-word headline, in the current language. */
export function verdictWord(verdict: Verdict): string {
  return verdict === "go" ? t("Yes") : verdict === "partial" ? t("Partly") : t("No");
}
/** The alert's cue plays first; the voice starts once it has rung (speech cuts any interface sound). */
const ALERT_CUE_MS = 420;

/** After a resume, the race window says how the reserve came back for this long. */
const RESUME_NOTICE_MS = 60_000;

/** How the reserve was carried over a restart: replayed from the game's file, partly, or not at all (never guessed). */
export function resumeText(report: ResumeReport, ride: boolean): string {
  const head = ride ? t("Ride resumed.") : t("Race resumed.");
  const missing = Math.round(report.missingS);
  const filled = Math.round(report.filledS);
  if (filled === 0) {
    if (report.unavailable === "demo" || missing < 3) return head;
    const why = report.unavailable === "unreadable" ? t("the game's ride file could not be read") : t("no game ride file covers it");
    return `${head} ${t("No power for the {duration} the app was closed ({why}): the reserve is as it was.", { duration: fmtDuration(missing), why })}`;
  }
  if (missing < 3) return `${head} ${t("Reserve replayed over {duration} from the game's ride file.", { duration: fmtDuration(filled) })}`;
  return `${head} ${t("Reserve replayed over {filled} from the game's ride file; {missing} without power, the reserve held as it was.", {
    filled: fmtDuration(filled),
    missing: fmtDuration(missing),
  })}`;
}

/** The headline of an alert, from the rule that spoke; a milestone said late counts the distance its sentence gives. */
export function alertTitle({ rule, text }: { rule: string; text: string }): string {
  const toGo = /^to-go-([\d.]+)km$/.exec(rule);
  if (toGo) return t("{km} km to go", { km: /[\d.,]+(?= km)/.exec(text)?.[0] ?? Number(toGo[1]) });
  if (rule.startsWith("reserve-back")) return t("Reserve back");
  if (rule.startsWith("reserve")) return t("Reserve");
  if (rule.startsWith("caution")) return t("Heart rate");
  if (rule.endsWith("-lost")) return t("Signal lost");
  if (rule.endsWith("-unread")) return t("Not read");
  if (rule.endsWith("-back")) return t("Signal back");
  if (rule === "over-cp") return t("Pace");
  if (rule === "climb-ahead") return t("Climb ahead");
  return t("Coach");
}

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
  const end = useConfirm(8000);
  const [recalKm, setRecalKm] = useState("");
  const [shortcutWarning, setShortcutWarning] = useState(false);
  const [voiceState, setVoiceState] = useState<"idle" | "recording" | "transcribing">("idle");
  const [voiceNotice, setVoiceNotice] = useState("");
  /** A handlebar remote key that could not be held when the race window opened. */
  const [remoteNotice, setRemoteNotice] = useState("");
  const page = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const otherQuestion = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const [reader] = useState(() => new AnswerReader(startSpeech));
  const recorder = useRef<VoiceRecorder | undefined>(undefined);

  const stopAndTranscribe = useCallback(async () => {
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
        setVoiceNotice(result.error ?? t("Could not transcribe."));
      }
    } catch {
      setVoiceState("idle");
      setVoiceNotice(t("Could not transcribe the recording."));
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
      await recorder.current.start(() => void stopAndTranscribe());
      if (!recorder.current.recording) return;
      setVoiceState("recording");
    } catch (e) {
      setVoiceState("idle");
      setVoiceNotice(microphoneProblem(e));
    }
  }, [voiceState, stopAndTranscribe]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  // The global shortcuts ask the race questions; in a ride, the same keys ask the ride's questions.
  useEffect(() => window.coach.onShortcutAsk((text) => void engine.ask(engine.mode === "ride" ? rideQuestion(text) : text)), [engine]);
  useEffect(() => window.coach.onShortcutVoice(() => void toggleVoiceCapture()), [toggleVoiceCapture]);
  useEffect(() => window.coach.onShortcutWarning((failed) => {
    setShortcutWarning(failed.some((f) => !f.role.startsWith("remote")));
    setRemoteNotice(failed.filter((f) => f.role.startsWith("remote")).map(remoteKeyMessage).join(" "));
  }), []);
  // The alerts stay silent while the rider records a question or it is being transcribed.
  useEffect(() => {
    engine.listening = voiceState !== "idle";
  }, [engine, voiceState]);
  useEffect(() => () => {
    recorder.current?.cancel();
    stopSpeech();
  }, []);
  useEffect(() => {
    if (voiceEnabled) {
      // The natural voice loads its model now rather than before the first answer.
      return prepareVoice();
    }
    stopSpeech();
    reader.silence();
  }, [voiceEnabled, reader]);
  // The start button is gone: the keyboard and the screen reader start from the race window.
  useEffect(() => page.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    if (typing) input.current?.focus();
    else if (returnFocus.current) {
      otherQuestion.current?.focus();
      returnFocus.current = false;
    }
  }, [typing]);

  const last = engine.exchanges[0];
  useEffect(() => {
    if (voiceEnabled && last) reader.follow(last);
  }, [voiceEnabled, reader, last, last?.ms, last?.text]);

  // Each new answer is announced by the sound of its verdict: the only sound of a question, so the buttons
  // that ask stay silent (and so does the microphone button, whose sound would be recorded).
  // The voice reads the answer once it is complete, and cuts what is left of the sound.
  const announced = useRef(last?.atMs);
  useEffect(() => {
    if (!last || announced.current === last.atMs) return;
    announced.current = last.atMs;
    playSfx(last.refused || !last.verdict ? "notice" : last.verdict);
  }, [last]);

  // The coach spoke first: the alert takes the stage until the rider asks again.
  const lastAlert = engine.alerts.at(-1);
  const alert = lastAlert && (!last || lastAlert.atMs > last.atMs) ? lastAlert : undefined;
  const announcedAlert = useRef(lastAlert?.atMs);
  useEffect(() => {
    if (!lastAlert || announcedAlert.current === lastAlert.atMs) return;
    announcedAlert.current = lastAlert.atMs;
    playSfx("alert");
    if (!voiceEnabled) return;
    const timer = setTimeout(() => {
      // The rider asked meanwhile: their answer comes first.
      if (isSpeaking() || (engine.exchanges[0]?.atMs ?? 0) > lastAlert.atMs) return;
      speak(lastAlert.text);
    }, ALERT_CUE_MS);
    return () => clearTimeout(timer);
  }, [engine, lastAlert, voiceEnabled]);

  const ageMs = alert ? Math.max(0, now - alert.atMs) : last ? Math.max(0, now - last.atMs) : 0;
  const fresh = ageMs < FRESH_MS;
  const pending = !alert && last !== undefined && last.ms === undefined && !last.restored;
  const resumeNotice = engine.resumed && now - engine.resumed.toMs < RESUME_NOTICE_MS ? resumeText(engine.resumed, engine.mode === "ride") : "";
  const ride = engine.mode === "ride";
  const progress = engine.progress();
  const completed = progress && !progress.still && engine.raceDistanceM > 0 ? 1 - progress.remainingM / engine.raceDistanceM : 0;
  // The numbers on the game's screen, shown as the game shows them.
  const screen = engine.onScreen(now);
  const otherGame = engine.game !== undefined && engine.game !== "zwift";
  const doneM = ride || otherGame ? engine.doneM() : undefined;
  const doneText = doneM === undefined ? "—" : screen?.distanceM !== undefined ? fmtFixed(doneM / 1000, screen.distanceDecimals ?? 1) : `${otherGame ? "≈ " : ""}${fmtKm(doneM)}`;
  const finished = progress?.finished === true;
  // Without the game's distance, the one left is worked out from the last speed; without any speed, it stays as typed.
  const estimated = !progress?.still && (progress?.estimated === true || (otherGame && screen?.distanceM === undefined));
  // Past the finish line, the strip stays as it was: the road beyond is not part of the race.
  const lastRelief = useRef<Relief | undefined>(undefined);
  if (!finished) {
    const course = ride || progress ? engine.courseContext() : undefined;
    lastRelief.current = reliefNow(course, progress && { distanceM: engine.raceDistanceM, remainingM: progress.remainingM });
  }
  const relief = lastRelief.current;
  // The demo has been played: its review opens by itself, once the visitor is done asking and the coach has spoken.
  const demoDone = engine.tourOver && !pending && !typing && voiceState === "idle" && !isSpeaking();
  useEffect(() => {
    if (demoDone) onFinish();
  }, [demoDone]);
  // The game logged the finish, or the distance the rider typed for another game is done: the end is offered straight away.
  const over = finished || (otherGame && progress !== undefined && progress.remainingM <= 0);
  useEffect(() => {
    if (over) end.arm();
  }, [over]);
  const readings = engine.readings.snapshot(now);
  const { power } = readings;
  // A game without the sensor shows 0: what the engine has then, from the rider's own sensors, or nothing.
  const shown = (sensor: Reading, value: number | undefined): Reading => (value ? { status: "ok", value } : sensor);
  const hr = shown(readings.hr, screen?.hr);
  const cadence = shown(readings.cadence, screen?.cadence);
  // Read on screen, the speed is that of now or unknown: the engine's own would be an older one, or an average.
  const speed = otherGame ? undefined : engine.liveSpeedKmh();
  const powerNow = screen?.powerW ?? power.value;
  const avg30 = power.status === "ok" ? engine.session.average(30) : undefined;
  const avg5m = power.status === "ok" ? engine.session.average(300) : undefined;
  // Outside Zwift, the power may never come: nothing is then known of the reserve.
  const reserve = (otherGame || engine.sensorsOnly) && engine.session.startT === undefined ? undefined : engine.session.balancePercent;
  const title = alert ? alertTitle(alert)
    : !last ? t("Coach ready") : last.refused ? t("Not enough data") : last.verdict ? verdictWord(last.verdict) : t("Analysis");
  const text = alert ? alert.text : last?.text ?? (last?.verdict ? withoutHeadline(last.quickText) : pending && last?.unanswered ? undefined : last?.quickText);
  const verdict = alert ? undefined : last?.verdict;
  const shownAt = alert?.atMs ?? last?.atMs;
  // Read by a screen reader: the verdict at once, then the whole sentence when it is complete, never word by word.
  // With the coach's voice on, only the headline: two voices would read the same sentence over each other.
  const announcement = shownAt === undefined || (!alert && last?.restored) ? ""
    : voiceEnabled || pending || !text ? title : `${title}. ${text}`;
  const responseTime = last?.ms !== undefined && !last.refused ? fmtDecimal(last.ms / 1000) : undefined;
  const demo = engine.source.kind === "demo";
  const groupAhead = engine.groupAheadSummary();
  const riders = engine.nearbyRiders();
  const visibleRiders = riders.filter((r) => {
    if (riderFilter === "ahead") return r.gapS > 1.5;
    if (riderFilter === "group") return Math.abs(r.gapS) <= 1.5;
    return true;
  });
  const source = engine.sourceLabel();
  // Without a game, or in one whose distance is not read, it stays unknown, or as the rider typed it.
  const notCounted = !ride && !demo && (progress ? progress.still === true : engine.game !== "zwift");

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
      ref={page}
      tabIndex={-1}
      aria-label={ride ? t("Ride in progress") : t("Race in progress")}
      className={expanded
        ? "grid min-h-full bg-background text-foreground md:h-full md:grid-cols-[352px_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] outline-none"
        : "race-shell bg-background text-foreground outline-none"}
      data-theme={raceDark ? "dark" : undefined}
    >
      <div className={expanded ? "race-shell min-w-0 md:overflow-y-auto" : "race-shell min-w-0 flex-1"}>
        <header className="race-header">
          <div className="mb-1 flex min-h-7 items-center justify-between gap-2">
            <p className="race-source">
              {!demo && (engine.game ? <GameIcon game={engine.game} size={13} /> : <Activity size={13} className="shrink-0" aria-hidden />)}
              <span className="leading-tight">{source}</span>
            </p>
            <div className="flex shrink-0 items-center gap-0.5">
              <Button
                type="button"
                variant={expanded ? "secondary" : "ghost"}
                size="xs"
                aria-expanded={expanded}
                aria-label={t("{label}: {detail}", {
                  label: riders.length > 0 ? riders.length : t("Peloton"),
                  detail: expanded ? t("Hide the Nearby riders and My data tables") : t("Show the Nearby riders and My data tables"),
                })}
                onClick={toggleExpanded}
              >
                <Users className="size-3.5" aria-hidden />
                <span>{riders.length > 0 ? riders.length : t("Peloton")}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={voiceEnabled ? t("Mute the coach") : t("Unmute the coach")}
                onClick={onToggleVoice}
              >
                {voiceEnabled ? <Volume2 className="size-3.5" aria-hidden /> : <VolumeX className="size-3.5 text-muted-foreground" aria-hidden />}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={raceDark ? t("Switch to light theme") : t("Switch to dark theme")}
                onClick={onToggleDark}
              >
                {raceDark ? <Sun className="size-3.5" aria-hidden /> : <Moon className="size-3.5" aria-hidden />}
              </Button>
            </div>
          </div>
          <div className="race-figures flex flex-wrap items-end justify-between gap-2">
            {ride
              ? <Metric label={t("Distance")} value={doneText} unit="km" />
              : <Metric label={finished ? t("Finish line crossed") : t("Remaining")} value={progress ? `${estimated && !finished ? "≈ " : ""}${fmtKm(progress.remainingM)}` : "—"} unit="km" />}
            {!ride && doneM !== undefined && <Metric label={t("Distance")} value={doneText} unit="km" />}
            <Metric className="text-right" label={t("Time")} value={fmtClock(engine.elapsedS())} />
          </div>
          {notCounted && <p className="text-[13px] text-muted-foreground">{t("The distance does not count down")}</p>}
        </header>
        {relief ? <ReliefStrip relief={relief} ride={ride} /> : !ride && <div className="race-progress" aria-hidden><i style={{ "--value": clampPercent(completed * 100) / 100 } as CSSProperties} /></div>}

        <section
          role="region"
          aria-label={t("Coach advice")}
          data-verdict={fresh ? verdict : undefined}
          data-alert-rule={alert?.rule}
          className="coach-stage flex flex-1 basis-0 flex-col overflow-y-auto px-4 py-2"
        >
          {shownAt !== undefined && <span key={shownAt} className="coach-wash" aria-hidden />}
          <div className="my-auto grid gap-2">
            <p className="sr-only" role="status" data-testid="advice-announcement">{announcement}</p>
            <div key={shownAt ?? 0} className={shownAt !== undefined ? "verdict-reveal" : undefined}>
              <h1 className={verdict ? "coach-verdict" : "coach-title"} data-length={title.length <= 3 ? "short" : title.length <= 6 ? "medium" : "long"}>{title}</h1>
              <p className="coach-text mt-1.5 text-[17px]/[1.3] wrap-anywhere">
                {text ? <StreamText key={alert ? `alert-${alert.atMs}` : last?.text === undefined ? "computed" : "phrased"} text={text} /> : pending ? null : engine.isTour
                  ? t("This is a demo: the rider and the race are made up, the coach is real. Try “Attack?” before and after the climb.")
                  : ride ? t("Ask a question during the ride.") : t("Ask a question during the race.")}
              </p>
            </div>
            {voiceState !== "idle" ? (
              <p className="flex items-center gap-1.5 text-[13px] font-[560] text-foreground" role="status">
                <Spinner />
                {voiceState === "recording" ? t("Listening… ({shortcut} to send)", { shortcut: shortcutLabel("V") }) : t("Transcribing locally…")}
              </p>
            ) : voiceNotice ? (
              <p className="text-[13px] text-muted-foreground" role="status">{voiceNotice}</p>
            ) : shownAt !== undefined && (
              <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
                {pending && <Spinner />}
                {alert && `${t("The coach spoke first")} · `}
                {!fresh ? t("Old advice · ask again")
                  : pending ? t("Coach is answering…")
                  : ageMs < 5000 ? t("Just now") : t("{duration} ago", { duration: fmtDuration(ageMs / 1000) })}
              </p>
            )}
            {engine.unsaved && <p className="text-[13px] text-muted-foreground" role="alert" data-testid="unsaved-notice">{t("This race is not being saved: check the free space on the disk. The coach carries on.")}</p>}
            {remoteNotice && <p className="text-[13px] text-muted-foreground" role="status">{remoteNotice}</p>}
            {resumeNotice && <p className="text-[13px] text-muted-foreground" role="status" data-testid="resume-notice">{resumeNotice}</p>}
          </div>
        </section>

        <section className="race-key grid grid-cols-2 gap-3 border-t px-4 py-2" aria-label={t("Key measures")}>
          <Metric label={t("W′ reserve")} value={<AnimatedNumber value={reserve} format={fmtInt} />} unit="%">
            <div className="echelon-gauge mt-1.5" aria-hidden><i style={{ "--value": clampPercent(reserve ?? 0) / 100 } as CSSProperties} /></div>
            {reserve !== undefined && reserve < 0 && <p className="text-[13px] text-muted-foreground">{t("Beyond your profile")}</p>}
          </Metric>
          <Metric label={t("Power · 30 s")} value={<AnimatedNumber value={avg30} format={fmtInt} />} unit="W">
            <p className="text-[13px] text-muted-foreground">{power.status === "ok" ? t("{power} W now", { power: fmtInt(powerNow ?? 0) }) : readingText(power)}</p>
          </Metric>
        </section>
        <section className="grid grid-cols-3 gap-2 border-t px-4 py-2" aria-label={t("Live measures")}>
          <LiveValue label={t("Heart rate")} reading={hr} unit="bpm" />
          <LiveValue label={t("Cadence")} reading={cadence} unit={t("rpm")} />
          <div className="min-w-0">
            <p className="metric-label">{t("Speed")}</p>
            <p className="live-value">
              {screen?.speedKmh !== undefined ? fmtFixed(screen.speedKmh, screen.speedDecimals ?? 0) : <AnimatedNumber value={speed} format={fmtInt} />}<span className="metric-unit">km/h</span>
            </p>
          </div>
        </section>

        {typing ? (
          <div className="grid gap-1.5 px-3 pt-1 pb-3">
            <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); send(); }}>
              <FieldLabel className="sr-only" htmlFor="question">{t("Your question")}</FieldLabel>
              <InputGroup className="h-11">
                <InputGroupInput
                  id="question"
                  ref={input}
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Escape") closeQuestion(); }}
                  placeholder={t("+80 W for 2 min?")}
                  autoComplete="off"
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton type="submit" size="icon-sm" aria-label={t("Send")} disabled={!question.trim()} data-sfx="none"><Send aria-hidden /></InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
              <Button type="button" variant="outline" size="icon" className="size-11" aria-label={t("Close question")} onClick={closeQuestion}><X aria-hidden /></Button>
            </form>
            {ride && (
              <div className="flex flex-wrap gap-1.5">
                <Button type="button" variant="outline" size="xs" data-sfx="none" onClick={() => { closeQuestion(); void engine.ask(t("how long can I hold this?")); }}>{t("How long?")}</Button>
                <Button type="button" variant="outline" size="xs" data-sfx="none" onClick={() => { closeQuestion(); void engine.ask(t("how am I doing?")); }}>{t("Status?")}</Button>
              </div>
            )}
            {!ride && engine.hasFreshRivals && (
              <div className="flex flex-wrap gap-1.5">
                <Button type="button" variant="outline" size="xs" data-sfx="none" onClick={() => { closeQuestion(); void engine.ask(t("stay here or bridge?")); }}>{t("Bridge?")}</Button>
                <Button type="button" variant="outline" size="xs" data-sfx="none" onClick={() => { closeQuestion(); void engine.ask(t("is the rider ahead strong?")); }}>{t("Rider ahead?")}</Button>
                <Button type="button" variant="outline" size="xs" data-sfx="none" onClick={() => { closeQuestion(); void engine.ask(t("how strong are the riders around me?")); }}>{t("Peloton form")}</Button>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_auto_auto] items-stretch gap-1.5 px-3 pt-1 pb-3">
            {ride ? (
              <>
                <AskButton primary label={t("Keep going?")} hint={shortcutLabel("A")} onClick={() => void engine.ask(t("how hard can I keep going?"))} />
                <AskButton label={t("Zone?")} hint={shortcutLabel("E")} onClick={() => void engine.ask(t("am I in the right zone?"))} />
              </>
            ) : (
              <>
                <AskButton primary label={t("Attack?")} hint={shortcutLabel("A")} onClick={() => void engine.ask(t("can I attack?"))} />
                <AskButton label={t("Status?")} hint={shortcutLabel("E")} onClick={() => void engine.ask(t("how am I doing?"))} />
              </>
            )}
            <Button
              type="button"
              variant={voiceState === "recording" ? "destructive" : "outline"}
              data-sfx="none"
              className={voiceState === "recording" ? "recording-ring h-full rounded-[12px] px-3" : "h-full rounded-[12px] px-3"}
              disabled={voiceState === "transcribing"}
              onClick={() => void toggleVoiceCapture()}
              aria-label={voiceState === "recording" ? t("Stop and send the voice question") : t("Ask by voice ({shortcut})", { shortcut: shortcutLabel("V") })}
              aria-pressed={voiceState === "recording"}
            >
              {voiceState === "recording" ? <Square className="size-4" aria-hidden /> : <Mic className="size-4" aria-hidden />}
            </Button>
            <Button ref={otherQuestion} type="button" variant="outline" className="h-full rounded-[12px] px-3" onClick={() => setTyping(true)} aria-label={t("Other question")}>{t("Other")}</Button>
          </div>
        )}

        <footer className="flex items-start justify-between gap-1 border-t px-2 py-1">
          <div className="min-w-0 flex-1">
            <Collapsible>
              <CollapsibleTrigger asChild>
                <Button type="button" variant="ghost" size="sm" className="[&[data-state=open]>svg]:rotate-180 [&>svg]:transition-transform">
                  {t("Details")}<ChevronDown aria-hidden />
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="grid gap-2.5 px-2 pt-1 pb-2">
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  {!ride && <><dt className="text-muted-foreground">{t("Target distance")}</dt><dd>{fmtKm(engine.raceDistanceM)} km</dd></>}
                  {groupAhead && <><dt className="text-muted-foreground">{t("Group ahead")}</dt><dd>{groupAhead}</dd></>}
                  {engine.game && progress && progress.lagS >= 20 && (
                    <><dt className="text-muted-foreground">{t("{game} lag", { game: GAME_NAMES[engine.game] })}</dt><dd>{fmtDuration(progress.lagS)}</dd></>
                  )}
                  {responseTime && <><dt className="text-muted-foreground">{t("Response")}</dt><dd>{responseTime} s{last?.error ? ` · ${t("computed locally")}` : ""}</dd></>}
                </dl>
                {!demo && !ride && (
                  <form className="flex items-center gap-1.5" onSubmit={(event) => { event.preventDefault(); applyRecalibration(); }}>
                    <FieldLabel className="sr-only" htmlFor="recal-km">{t("Correct the remaining distance (km)")}</FieldLabel>
                    <InputGroup className="h-8.5 max-w-40">
                      <InputGroupInput
                        id="recal-km"
                        inputMode="decimal"
                        value={recalKm}
                        onChange={(event) => setRecalKm(event.target.value)}
                        placeholder={t("Remaining km")}
                      />
                      <InputGroupAddon align="inline-end">
                        <InputGroupButton type="submit" size="xs" disabled={parsePositive(recalKm) === undefined}>OK</InputGroupButton>
                      </InputGroupAddon>
                    </InputGroup>
                  </form>
                )}
                {shortcutWarning && (
                  <p className="text-xs text-muted-foreground">{t("A global shortcut is already taken by another app.")}</p>
                )}
              </CollapsibleContent>
            </Collapsible>
          </div>
          {end.armed ? (
            <Button type="button" variant="destructive" size="sm" onClick={() => end.confirm(onFinish)} data-sfx="none">{t("Confirm")}</Button>
          ) : (
            <Button type="button" variant="ghost" size="sm" onClick={end.arm}>{t("Finish")}</Button>
          )}
        </footer>
      </div>

      {expanded && (
        <aside className="rise flex min-w-0 flex-col gap-4 border-t border-border p-4 md:min-h-0 md:overflow-y-auto md:border-t-0 md:border-l" aria-label={t("Race tables")}>
          <section aria-labelledby="my-live-table">
            <h2 id="my-live-table" className="section-title mb-2">{t("My data")}</h2>
            <Table aria-label={t("My live data")} className="text-xs">
              <TableHeader>
                <TableRow>
                  <TableHead>Watts</TableHead>
                  <TableHead>30 s / 5 min</TableHead>
                  <TableHead>{t("HR")}</TableHead>
                  <TableHead>{t("Cadence")}</TableHead>
                  <TableHead className="text-right">{t("Speed")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell className="font-[640]">
                    {power.status === "ok" && powerNow !== undefined ? `${fmtInt(powerNow)} W` : "—"}
                    {power.status === "ok" && powerNow !== undefined && engine.myWeightKg && (
                      <span className="ml-1 font-normal text-muted-foreground">
                        ({fmtDecimal(powerNow / engine.myWeightKg)})
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    {avg30 !== undefined ? `${fmtInt(avg30)}` : "—"} / {avg5m !== undefined ? `${fmtInt(avg5m)} W` : "—"}
                  </TableCell>
                  <TableCell>{readingText(hr, "bpm")}</TableCell>
                  <TableCell>{readingText(cadence, t("rpm"))}</TableCell>
                  <TableCell className="text-right">
                    {otherGame
                      ? screen?.speedKmh !== undefined ? `${fmtFixed(screen.speedKmh, screen.speedDecimals ?? 0)} km/h` : "—"
                      : progress && progress.speedKmh > 0 ? `${fmtDecimal(progress.speedKmh)} km/h` : "—"}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </section>

          <section className="flex flex-col gap-2 border-t border-border pt-4" aria-labelledby="nearby-riders-table">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="nearby-riders-table" className="section-title">
                {t("Nearby riders")} {riders.length > 0 ? `(${riders.length})` : ""}
              </h2>
              <div className="flex flex-wrap items-center gap-1.5">
                {riders.length > 0 && (
                  <ToggleGroup
                    variant="outline"
                    type="single"
                    size="sm"
                    value={riderFilter}
                    onValueChange={(value) => { if (value === "all" || value === "ahead" || value === "group") setRiderFilter(value); }}
                    aria-label={t("Filter riders")}
                  >
                    <ToggleGroupItem value="all" className="h-6 px-2 text-xs">{t("All")}</ToggleGroupItem>
                    <ToggleGroupItem value="ahead" className="h-6 px-2 text-xs">{t("Ahead")}</ToggleGroupItem>
                    <ToggleGroupItem value="group" className="h-6 px-2 text-xs">{t("Group")}</ToggleGroupItem>
                  </ToggleGroup>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={riders.length === 0}
                  data-sfx="none"
                  onClick={() => void engine.ask(t("how strong are the riders around me?"))}
                >
                  {t("Analyze peloton")}
                </Button>
              </div>
            </div>
            {riders.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {engine.sensorsOnly
                  ? t("Borduro sees no game on this computer, so no other riders either.")
                  : engine.game && otherGame
                    ? t("Borduro does not see the other riders in {game}.", { game: GAME_NAMES[engine.game] })
                    : t("No riders detected yet. In Zwift, the riders around you show here when the Sauce for Zwift app is running (name, flag, watts, heart rate, cadence, draft).")}
              </p>
            ) : (
              <div>
                <Table aria-label={t("Nearby riders, live")} className="text-xs">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-16">{t("Gap")}</TableHead>
                      <TableHead>{t("Rider")}</TableHead>
                      <TableHead className="text-right">Watts / FTP</TableHead>
                      <TableHead className="text-right">{t("HR / Cad.")}</TableHead>
                      <TableHead className="text-right">{t("Speed / Draft")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleRiders.map((rider) => (
                      <RiderRow
                        key={rider.id}
                        rider={rider}
                        onInspect={() =>
                          void engine.ask(t("how strong is {name}?", { name: rider.firstName ?? rider.name }), {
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
  const gapLabel = `${rider.gapS > 0 ? "+" : ""}${fmtDecimal(rider.gapS)} s`;
  return (
    <TableRow>
      <TableCell className={rider.gapS > 1.5 ? "font-[600]" : "text-muted-foreground"}>{gapLabel}</TableCell>
      {/* The one column that gives way: a long name or team is cut rather than pushing the figures out. */}
      <TableCell className="w-full max-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          {rider.flag && <span title={rider.country}>{rider.flag}</span>}
          <Button
            type="button"
            variant="link"
            className="h-auto min-h-6 min-w-0 shrink justify-start p-0 text-left text-xs font-[600]"
            onClick={onInspect}
            title={t("Ask the coach how strong this rider is")}
            data-sfx="none"
          >
            <span className="truncate" title={rider.name}>{rider.name}</span>
          </Button>
          {rider.category && <Badge size="sm">{rider.category}</Badge>}
        </div>
        {(rider.country || rider.team || rider.racingScore) && (
          <p className="truncate text-[11px] text-muted-foreground">
            {[rider.country, rider.team, rider.racingScore ? `RS ${rider.racingScore}` : undefined].filter(Boolean).join(" · ")}
          </p>
        )}
      </TableCell>
      <TableCell className="text-right">
        <div className="font-[600]">{rider.powerW !== undefined ? `${fmtInt(rider.powerW)} W` : "—"}</div>
        <div className="text-[11px] text-muted-foreground">
          {[
            rider.wkg !== undefined ? `${fmtDecimal(rider.wkg)} W/kg` : undefined,
            rider.ftpWkg !== undefined ? `FTP ${fmtDecimal(rider.ftpWkg)}` : undefined,
          ].filter(Boolean).join(" · ") || "—"}
        </div>
      </TableCell>
      <TableCell className="text-right">
        <div>{rider.hr !== undefined ? `${fmtInt(rider.hr)} bpm` : "—"}</div>
        {rider.cadence !== undefined && <div className="text-[11px] text-muted-foreground">{fmtInt(rider.cadence)} {t("rpm")}</div>}
      </TableCell>
      <TableCell className="text-right">
        <div>{rider.speedKmh !== undefined ? fmtDecimal(rider.speedKmh) : "—"}</div>
        {rider.draftW !== undefined && rider.draftW > 0 && (
          <div className="text-[11px] text-muted-foreground">-{fmtInt(rider.draftW)} W</div>
        )}
      </TableCell>
    </TableRow>
  );
}

/** The ride's question asked by a race shortcut: attack becomes "how hard can I keep going?", status the zone. */
function rideQuestion(text: string): string {
  if (text === t("can I attack?")) return t("how hard can I keep going?");
  if (text === t("how am I doing?")) return t("am I in the right zone?");
  return text;
}

function AskButton({ label, hint, onClick, primary = false }: { label: string; hint: string; onClick: () => void; primary?: boolean }) {
  return (
    <Button
      type="button"
      variant={primary ? "default" : "outline"}
      className="grid h-auto min-h-[52px] justify-start justify-items-start gap-[3px] rounded-[12px] px-2.5 py-[7px] text-left text-[14px] font-[620]"
      onClick={onClick}
      data-sfx="none"
    >
      {label}
      <Kbd className={primary ? "bg-primary-foreground/15 text-primary-foreground" : undefined}>{hint}</Kbd>
    </Button>
  );
}

/** Drops the verdict headline ("Yes: …", "Oui : …"), already shown as the title. A warning said before it stays. */
function withoutHeadline(text: string): string {
  return text.replace(/^\p{L}+\s?:\s+/u, "");
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, value));
}

/** Compact, always visible value (heart rate, cadence): the reading, or the sensor state. */
function LiveValue({ label, reading, unit }: { label: string; reading: Reading; unit: string }) {
  const ok = reading.status === "ok" && reading.value !== undefined;
  return (
    <div className="min-w-0">
      <p className="metric-label">{label}</p>
      <p className={ok ? "live-value" : "pt-1 text-[13px] text-muted-foreground"}>
        {ok ? <AnimatedNumber value={reading.value} format={fmtInt} /> : readingText(reading)}
        {ok && <span className="metric-unit">{unit}</span>}
      </p>
    </div>
  );
}

function readingText(reading: Reading, unit = ""): string {
  if (reading.status === "ok" && reading.value !== undefined) return `${fmtInt(reading.value)} ${unit}`.trim();
  if (reading.status === "missing") return t("No data");
  if (reading.status === "stale") return reading.fileActive ? t("Waiting for file") : reading.onScreen ? t("Not read") : t("Signal lost");
  return t("Value rejected");
}
